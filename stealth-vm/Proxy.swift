import Foundation
import Network

struct Proxy: Decodable {
    enum Kind: String, Decodable { case http, https, socks5 }
    let kind: Kind
    let host: String
    let port: UInt16
    let username: String
    let password: String

    static func readConfig() -> Proxy? {
        // Read exactly one line. The same pipe later carries binary VM commands.
        var data = Data()
        var byte: UInt8 = 0
        while data.count < 8192 && read(STDIN_FILENO, &byte, 1) == 1 {
            if byte == 10 {
                guard let p = try? JSONDecoder().decode(Proxy.self, from: data),
                      p.port > 0, (1...253).contains(p.host.utf8.count),
                      p.host.utf8.allSatisfy({ (48...57).contains($0) || (97...122).contains($0) || [45,46,58].contains($0) }),
                      p.username.isEmpty == p.password.isEmpty,
                      p.username.utf8.count <= 255, p.password.utf8.count <= 255,
                      !p.username.contains(":")
                else { return nil }
                return p
            }
            data.append(byte)
        }
        return nil
    }

    // Only the configured endpoint is resolved on the host. Never retry directly.
    func open() -> Tunnel? {
        let tunnel = Tunnel(host: host, port: port, tls: kind == .https)
        guard tunnel.ready() else { return nil }
        if kind == .socks5 {
            let method: UInt8 = username.isEmpty ? 0 : 2
            guard tunnel.send(Data([5,1,method])), tunnel.take(2) == Data([5,method]) else { return nil }
            if method == 2 {
                var auth = Data([1, UInt8(username.utf8.count)])
                auth.append(contentsOf: username.utf8)
                auth.append(UInt8(password.utf8.count))
                auth.append(contentsOf: password.utf8)
                guard tunnel.send(auth), tunnel.take(2) == Data([1,0]) else { return nil }
            }
        }
        return tunnel
    }

    func connect(_ name: String, _ target: UInt16) -> Tunnel? {
        guard target == 80 || target == 443,
              WebRelay.allowedName(name) else { return nil }
        if kind == .socks5 {
            var request = Data([5,1,0,3,UInt8(name.utf8.count)])
            request.append(contentsOf: name.utf8)
            request.append(contentsOf: [UInt8(target >> 8),UInt8(truncatingIfNeeded: target)])
            guard let tunnel = open(), tunnel.send(request),
                  let reply = tunnel.take(4), reply.prefix(3) == Data([5,0,0]) else { return nil }
            return finishSOCKS(tunnel, type: reply[3])
        }
        guard let tunnel = open() else { return nil }
        let authority = "\(name):\(target)"
        var request = "CONNECT \(authority) HTTP/1.1\r\nHost: \(authority)\r\n"
        if !username.isEmpty {
            let token = Data("\(username):\(password)".utf8).base64EncodedString()
            request += "Proxy-Authorization: Basic \(token)\r\n"
        }
        guard tunnel.send(Data((request + "\r\n").utf8)), tunnel.accepted() else { return nil }
        return tunnel
    }

    private func finishSOCKS(_ tunnel: Tunnel, type: UInt8) -> Tunnel? {
        let length: Int
        switch type {
        case 1: length = 4
        case 4: length = 16
        case 3:
            guard let n = tunnel.take(1)?.first, n > 0 else { return nil }
            length = Int(n)
        default: return nil
        }
        guard tunnel.take(length + 2) != nil else { return nil }
        return tunnel
    }
}

// One worker per relay slot. Network.framework handles TLS and system trust for HTTPS proxies.
final class Tunnel {
    private let connection: NWConnection
    private var buffer = Data()
    private let deadline = DispatchTime.now() + 12

    init(host: String, port: UInt16, tls: Bool) {
        connection = NWConnection(host: NWEndpoint.Host(host), port: NWEndpoint.Port(rawValue: port)!,
                                  using: tls ? .tls : .tcp)
    }
    deinit { connection.cancel() }

    func ready() -> Bool {
        let done = DispatchSemaphore(value: 0)
        connection.stateUpdateHandler = { state in
            switch state {
            case .ready, .failed, .cancelled, .waiting: done.signal()
            default: break
            }
        }
        connection.start(queue: .global(qos: .utility))
        guard done.wait(timeout: deadline) == .success, case .ready = connection.state else { return false }
        return true
    }

    func send(_ data: Data, streaming: Bool = false) -> Bool {
        let done = DispatchSemaphore(value: 0)
        var success = false
        connection.send(content: data, completion: .contentProcessed { error in
            success = error == nil
            done.signal()
        })
        return done.wait(timeout: streaming ? .now() + 15 : deadline) == .success && success
    }

    private func receive(until end: DispatchTime) -> Data? {
        let done = DispatchSemaphore(value: 0)
        var result: Data?
        connection.receive(minimumIncompleteLength: 1, maximumLength: 32768) { data, _, _, _ in
            result = data
            done.signal()
        }
        guard done.wait(timeout: end) == .success, let result, !result.isEmpty else { return nil }
        return result
    }

    func take(_ count: Int) -> Data? {
        while buffer.count < count {
            guard let data = receive(until: deadline) else { return nil }
            buffer.append(data)
        }
        defer { buffer.removeFirst(count) }
        // removeFirst preserves Data indices. SOCKS fields use zero-based offsets.
        return Data(buffer.prefix(count))
    }

    func accepted() -> Bool {
        let separator = Data("\r\n\r\n".utf8)
        while buffer.count <= 16384 {
            if let range = buffer.range(of: separator) {
                let status = String(decoding: buffer[..<range.lowerBound], as: UTF8.self)
                    .prefix(while: { $0 != "\r" && $0 != "\n" }).split(separator: " ")
                buffer.removeSubrange(..<range.upperBound)
                return status.count >= 2 && ["HTTP/1.0", "HTTP/1.1"].contains(status[0])
                    && status[1] == "200"
            }
            guard let data = receive(until: deadline) else { return false }
            buffer.append(data)
        }
        return false
    }

    func relay(_ guest: Int32) {
        let finished = DispatchGroup()
        finished.enter()
        DispatchQueue.global(qos: .utility).async { [self] in
            defer { Darwin.shutdown(guest, SHUT_RDWR); finished.leave() }
            while true {
                if buffer.isEmpty {
                    guard let chunk = receive(until: .now() + 120) else { return }
                    buffer = chunk
                }
                var out = pollfd(fd: guest, events: Int16(POLLOUT), revents: 0)
                guard poll(&out, 1, 15000) > 0 else { return }
                let n = buffer.withUnsafeBytes { Darwin.send(guest, $0.baseAddress, $0.count, MSG_DONTWAIT) }
                guard n > 0 else { return }
                buffer.removeFirst(n)
            }
        }
        var bytes = [UInt8](repeating: 0, count: 32768)
        while true {
            var input = pollfd(fd: guest, events: Int16(POLLIN), revents: 0)
            guard poll(&input, 1, 120000) > 0 else { break }
            let n = read(guest, &bytes, bytes.count)
            guard n > 0, send(Data(bytes.prefix(n)), streaming: true) else { break }
        }
        connection.cancel()
        finished.wait()
    }
}
