import Foundation
import Virtualization

// Only the VM socket device can reach this listener. Chromium retains TLS end to end.
final class WebRelay: NSObject, VZVirtioSocketListenerDelegate {
    private let slots = DispatchSemaphore(value: 48)
    private let listener = VZVirtioSocketListener()

    private let torSocket: String?

    private let proxy: Proxy?

    init(torSocket: String? = nil, proxy: Proxy? = nil) {
        self.proxy = proxy
        self.torSocket = torSocket
    }

    func install(on socket: VZVirtioSocketDevice) {
        listener.delegate = self
        socket.setSocketListener(listener, forPort: 5043)
    }

    func listener(_ listener: VZVirtioSocketListener,
                  shouldAcceptNewConnection connection: VZVirtioSocketConnection,
                  from socketDevice: VZVirtioSocketDevice) -> Bool {
        guard slots.wait(timeout: .now()) == .success else { return false }
        let fd = connection.fileDescriptor
        DispatchQueue.global(qos: .utility).async { [slots, torSocket, proxy] in
            defer { slots.signal() }
            withExtendedLifetime(connection) {
                Self.serve(fd, torSocket: torSocket, proxy: proxy)
                Darwin.shutdown(fd, SHUT_RDWR)
            }
        }
        return true
    }

    static func allowedName(_ name: String, viaTor: Bool = false) -> Bool {
        let labels = name.lowercased().split(separator: ".", omittingEmptySubsequences: false)
        guard name.utf8.count <= 253, labels.count > 1, let suffix = labels.last,
              !["localhost", "local", "lan", "internal", "home", "arpa", "i2p"].contains(suffix),
              suffix.contains(where: { $0.isLetter }) else { return false }
        if suffix == "onion" {
            let service = labels[labels.count - 2]
            guard viaTor, service.utf8.count == 56,
                  service.utf8.allSatisfy({ (97...122).contains($0) || (50...55).contains($0) })
            else { return false }
        }
        return labels.allSatisfy {
            (1...63).contains($0.utf8.count) && $0.first != "-" && $0.last != "-" &&
            $0.utf8.allSatisfy { (97...122).contains($0) || (48...57).contains($0) || $0 == 45 }
        }
    }

    static func allowedAddress(_ address: in_addr) -> Bool {
        let ip = UInt32(bigEndian: address.s_addr)
        let a = ip >> 24, b = ip >> 16 & 255
        // Some macOS tunnel resolvers map public names to synthetic 240.0.0.0/8 addresses.
        return a != 0 && a != 10 && a != 127 && (a < 224 || a == 240) &&
            !(a == 100 && (64...127).contains(b)) && !(a == 169 && b == 254) &&
            !(a == 172 && (16...31).contains(b)) && !(a == 192 && [0, 168].contains(b)) &&
            !(a == 198 && [18, 19].contains(b)) &&
            ip >> 8 != 0xC63364 && ip >> 8 != 0xCB0071
    }

    static func connectWeb(_ name: String, _ port: UInt16, torSocket: String?) -> Int32? {
        guard allowedName(name, viaTor: torSocket != nil), port == 80 || port == 443 else { return nil }
        if let torSocket {
            return connectTor(name, port, path: torSocket)
        }
        var hints = addrinfo()
        hints.ai_family = AF_INET
        hints.ai_socktype = SOCK_STREAM
        var results: UnsafeMutablePointer<addrinfo>?
        guard getaddrinfo(name + ".", String(port), &hints, &results) == 0,
              let first = results else { return nil }
        defer { freeaddrinfo(first) }
        var next = results
        while let entry = next?.pointee {
            next = entry.ai_next
            let ip = entry.ai_addr.withMemoryRebound(to: sockaddr_in.self, capacity: 1) {
                $0.pointee.sin_addr
            }
            guard allowedAddress(ip) else { continue }
            let fd = socket(AF_INET, SOCK_STREAM, 0)
            guard fd >= 0 else { return nil }
            var timeout: Int32 = 10
            setsockopt(fd, IPPROTO_TCP, TCP_CONNECTIONTIMEOUT, &timeout,
                       socklen_t(MemoryLayout<Int32>.size))
            if Darwin.connect(fd, entry.ai_addr, entry.ai_addrlen) == 0 { return fd }
            close(fd)
        }
        return nil
    }

    private static func connectTor(_ name: String, _ port: UInt16, path: String) -> Int32? {
        var address = sockaddr_un()
        address.sun_family = sa_family_t(AF_UNIX)
        address.sun_len = UInt8(MemoryLayout<sockaddr_un>.size)
        let bytes = Array(path.utf8) + [0]
        guard bytes.count <= MemoryLayout.size(ofValue: address.sun_path) else { return nil }
        withUnsafeMutableBytes(of: &address.sun_path) { $0.copyBytes(from: bytes) }
        let fd = socket(AF_UNIX, SOCK_STREAM, 0)
        guard fd >= 0 else { return nil }
        var success = false
        defer { if !success { close(fd) } }
        var timeout = timeval(tv_sec: name.lowercased().hasSuffix(".onion") ? 55 : 14, tv_usec: 0)
        let size = socklen_t(MemoryLayout<timeval>.size)
        guard setsockopt(fd, SOL_SOCKET, SO_RCVTIMEO, &timeout, size) == 0,
              setsockopt(fd, SOL_SOCKET, SO_SNDTIMEO, &timeout, size) == 0,
              withUnsafePointer(to: &address, { ptr in
                  ptr.withMemoryRebound(to: sockaddr.self, capacity: 1) {
                      Darwin.connect(fd, $0, socklen_t($0.pointee.sa_len))
                  }
              }) == 0 else { return nil }

        func receive(_ count: Int) -> [UInt8]? {
            var data = [UInt8](repeating: 0, count: count)
            return recv(fd, &data, count, MSG_WAITALL) == count ? data : nil
        }
        let greeting: [UInt8] = [5, 1, 0]
        guard write(fd, greeting, 3) == 3, receive(2) == [5, 0] else { return nil }
        // SOCKS domain requests keep name resolution inside Tor.
        var request: [UInt8] = [5, 1, 0, 3, UInt8(name.utf8.count)]
        request.append(contentsOf: name.utf8)
        request += [UInt8(port >> 8), UInt8(truncatingIfNeeded: port)]
        guard write(fd, request, request.count) == request.count,
              let reply = receive(4), reply.prefix(3) == [5, 0, 0],
              reply[3] == 1 || reply[3] == 4,
              receive(reply[3] == 1 ? 6 : 18) != nil else { return nil }
        success = true
        return fd
    }

    static func serve(_ guest: Int32, torSocket: String?, proxy: Proxy?) {
        var request = [UInt8]()
        var byte: UInt8 = 0
        let deadline = DispatchTime.now() + 5
        while request.count < 256 && DispatchTime.now() < deadline {
            var p = pollfd(fd: guest, events: Int16(POLLIN), revents: 0)
            guard poll(&p, 1, 5000) > 0, read(guest, &byte, 1) == 1 else { return }
            request.append(byte)
            if request.count == Int(request[0]) + 3 { break }
        }
        guard request.count >= 4, request.count == Int(request[0]) + 3,
              let name = String(bytes: request.dropFirst(3), encoding: .ascii) else { return }
        let port = UInt16(request[1]) << 8 | UInt16(request[2])
        if let proxy {
            guard let tunnel = proxy.connect(name, port) else { return }
            byte = 1
            if write(guest, &byte, 1) == 1 { tunnel.relay(guest) }
            return
        }
        guard let web = connectWeb(name, port, torSocket: torSocket) else { return }
        defer { close(web) }
        byte = 1
        guard write(guest, &byte, 1) == 1 else { return }
        var descriptors = [pollfd(fd: guest, events: Int16(POLLIN), revents: 0),
                           pollfd(fd: web, events: Int16(POLLIN), revents: 0)]
        var data = [UInt8](repeating: 0, count: 32768)
        data.withUnsafeMutableBytes { bytes in
            let ptr = bytes.baseAddress!
            while poll(&descriptors, 2, 120000) > 0 {
                for i in 0...1 where descriptors[i].revents != 0 {
                    let count = read(descriptors[i].fd, ptr, bytes.count)
                    if count <= 0 { return }
                    var target = pollfd(fd: descriptors[1-i].fd, events: Int16(POLLOUT), revents: 0)
                    var offset = 0
                    while offset < count {
                        guard poll(&target, 1, 15000) > 0 else { return }
                        let n = send(target.fd, ptr.advanced(by: offset), count-offset, MSG_DONTWAIT)
                        if n <= 0 { return }
                        offset += n
                    }
                }
            }
        }
    }
}
