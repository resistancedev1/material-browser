import AppKit
import Virtualization

func fail(_ reason: String) -> Never {
    FileHandle.standardError.write(Data((reason + "\n").utf8))
    exit(1)
}

final class Host: NSObject, VZVirtualMachineDelegate, NSWindowDelegate, NSApplicationDelegate {
    let machine: VZVirtualMachine
    let input = Pipe()
    let relay = WebRelay(torSocket: torSocket, proxy: proxy)
    var window: NSWindow?

    init(disk: URL, mode: String?) throws {
        let config = VZVirtualMachineConfiguration()
        let linux = VZLinuxBootLoader(kernelURL: URL(fileURLWithPath: "Image"))
        linux.initialRamdiskURL = URL(fileURLWithPath: "initrd.gz")
        // Chromium 149 video capture hits SIGILL (CNTD) on this virtual ARM CPU.
        linux.commandLine = "console=tty0 console=hvc0 quiet panic=-1 arm64.nosme arm64.nosve" +
            (mode.map { " stealth.test=" + $0 } ?? "")
        config.bootLoader = linux
        config.cpuCount = 2
        config.memorySize = 2048 * 1024 * 1024
        let attachment = try VZDiskImageStorageDeviceAttachment(url: disk, readOnly: false)
        config.storageDevices = [VZVirtioBlockDeviceConfiguration(attachment: attachment)]
        if mode == "build" || mode == "resolve" {
            let repo = VZVirtioFileSystemDeviceConfiguration(tag: "repo")
            repo.share = VZSingleDirectoryShare(directory: VZSharedDirectory(
                url: URL(fileURLWithPath: "repo"), readOnly: true))
            config.directorySharingDevices = [repo]
        }
        if mode != "resolve" {
            let building = mode == "build"
            let extra = try VZDiskImageStorageDeviceAttachment(
                url: URL(fileURLWithPath: building ? "profile.tmp" : "rootfs.raw"), readOnly: !building)
            config.storageDevices.append(VZVirtioBlockDeviceConfiguration(attachment: extra))
        }
        let gpu = VZVirtioGraphicsDeviceConfiguration()
        gpu.scanouts = [VZVirtioGraphicsScanoutConfiguration(widthInPixels: 1024, heightInPixels: 640)]
        config.graphicsDevices = [gpu]
        config.keyboards = [VZUSBKeyboardConfiguration()]
        config.pointingDevices = [VZUSBScreenCoordinatePointingDeviceConfiguration()]
        config.entropyDevices = [VZVirtioEntropyDeviceConfiguration()]
        config.socketDevices = [VZVirtioSocketDeviceConfiguration()]
        let serial = VZVirtioConsoleDeviceSerialPortConfiguration()
        serial.attachment = VZFileHandleSerialPortAttachment(
            fileHandleForReading: input.fileHandleForReading, fileHandleForWriting: tabMode ? .standardError : .standardOutput)
        config.serialPorts = [serial]
        try config.validate()
        machine = VZVirtualMachine(configuration: config)
        super.init()
        machine.delegate = self
        if online, let socket = machine.socketDevices.first as? VZVirtioSocketDevice {
            relay.install(on: socket)
        }
    }

    var connection: VZVirtioSocketConnection?
    var channel: FileHandle?
    var response = Data()
    var closing = false
    var ready = false

    func connect() {
        let socket = machine.socketDevices[0] as! VZVirtioSocketDevice
        socket.connect(toPort: 5042) { result in
            guard case .success(let link) = result else {
                DispatchQueue.main.asyncAfter(deadline: .now() + 0.3) { self.connect() }
                return
            }
            self.connection = link
            let file = FileHandle(fileDescriptor: link.fileDescriptor, closeOnDealloc: false)
            self.channel = file
            if tabMode {
                self.send(online ? "web" : "tab")
                let fd = link.fileDescriptor
                DispatchQueue.global().async {
                    pump(from: STDIN_FILENO, to: fd)
                    Darwin.shutdown(fd, SHUT_WR)
                }
                DispatchQueue.global().async {
                    pump(from: fd, to: STDOUT_FILENO)
                    Darwin.shutdown(fd, SHUT_RDWR)
                }
                return
            }
            let greeting = testing ? args[2] + " " + args[3] : "start"
            self.send(greeting)
            file.readabilityHandler = { handle in
                let bytes = handle.availableData
                if bytes.isEmpty { handle.readabilityHandler = nil; return }
                DispatchQueue.main.async {
                    self.response.append(bytes)
                    let expected = Data("READY\n".utf8)
                    guard expected.starts(with: self.response) else { fail("Invalid bridge response") }
                    if self.response == expected {
                        handle.readabilityHandler = nil
                        self.ready = true
                        print("VSOCK READY")
                        self.window?.title = "Material Stealth"
                        if testing || self.closing { self.shutdown() }
                    }
                }
            }
        }
    }

    func send(_ line: String) {
        do { try channel?.write(contentsOf: Data((line + "\n").utf8)) }
        catch { fail(String(describing: error)) }
    }

    func shutdown() {
        closing = true
        window?.title = "Material Stealth — завершение работы"
        if ready {
            send("stop")
            ready = false
        }
    }

    func windowShouldClose(_ sender: NSWindow) -> Bool {
        shutdown()
        return false
    }

    func show() {
        let rect = NSRect(x: 0, y: 0, width: 1024, height: 640)
        let view = VZVirtualMachineView(frame: rect)
        view.virtualMachine = machine
        view.capturesSystemKeys = true
        let panel = NSWindow(contentRect: rect, styleMask: [.titled, .closable, .miniaturizable, .resizable],
                             backing: .buffered, defer: false)
        panel.title = "Material Stealth — запуск Chromium"
        panel.contentView = view
        panel.delegate = self
        panel.center()
        panel.makeKeyAndOrderFront(nil)
        panel.makeFirstResponder(view)
        window = panel
        NSApp.activate(ignoringOtherApps: true)
    }

    func guestDidStop(_ virtualMachine: VZVirtualMachine) { exit(0) }
    func virtualMachine(_ virtualMachine: VZVirtualMachine, didStopWithError error: Error) {
        fail(String(describing: error))
    }

    func applicationShouldTerminate(_ sender: NSApplication) -> NSApplication.TerminateReply {
        if machine.state == .stopped { return .terminateNow }
        shutdown()
        return .terminateCancel
    }
}

func pump(from source: Int32, to target: Int32) {
    var buffer = [UInt8](repeating: 0, count: 65536)
    buffer.withUnsafeMutableBytes { bytes in
        let address = bytes.baseAddress!
        while true {
            var input = pollfd(fd: source, events: Int16(POLLIN), revents: 0)
            if poll(&input, 1, -1) < 0 && errno == EINTR { continue }
            let count = read(source, address, bytes.count)
            if count < 0 && (errno == EINTR || errno == EAGAIN) { continue }
            if count <= 0 { return }
            var offset = 0
            while offset < count {
                var output = pollfd(fd: target, events: Int16(POLLOUT), revents: 0)
                if poll(&output, 1, -1) < 0 && errno == EINTR { continue }
                let n = write(target, address.advanced(by: offset), count - offset)
                if n < 0 && (errno == EINTR || errno == EAGAIN) { continue }
                if n <= 0 { return }
                offset += n
            }
        }
    }
}

guard VZVirtualMachine.isSupported else { fail("Virtualization unavailable") }
// Own the temporary directory outside the tab so cleanup survives browser shutdown.
func runTor(_ id: UUID, browserPID: Int32) throws -> Int32 {
    let files = FileManager.default
    let temp = URL(fileURLWithPath: "/private/tmp/material-" + id.uuidString)
    try files.createDirectory(at: temp, withIntermediateDirectories: false,
                              attributes: [.posixPermissions: 0o700])
    defer { try? files.removeItem(at: temp) }
    guard let resources = Bundle.main.resourceURL else { fail("Missing resources") }
    let folder = resources.appendingPathComponent("Tor/tor")
    let process = Process()
    process.executableURL = folder.appendingPathComponent("tor")
    process.currentDirectoryURL = folder
    process.arguments = ["-f", "-", "--DataDirectory", temp.path,
                         "--SocksPort", "unix:" + temp.appendingPathComponent("socks").path,
                         "--Log", "notice stdout", "--__OwningControllerProcess", String(browserPID)]
    process.standardInput = FileHandle.standardInput
    process.standardOutput = FileHandle.standardOutput
    signal(SIGTERM, SIG_IGN)
    let stop = DispatchSource.makeSignalSource(signal: SIGTERM, queue: .global())
    stop.setEventHandler { if process.isRunning { process.terminate() } }
    try process.run()
    stop.resume()
    process.waitUntilExit()
    stop.cancel()
    return process.terminationStatus
}

let args = CommandLine.arguments
if args.count == 4 && args[1] == "--tor-client" {
    guard let id = UUID(uuidString: args[2]), let owner = Int32(args[3]), owner > 1 else {
        fail("Invalid Tor session")
    }
    do { exit(try runTor(id, browserPID: owner)) }
    catch { fail("Could not start Tor") }
}
let torMode = args.count == 4 && args[2] == "--tab-tor"
let torSocket = torMode ? args[3] : nil
if args == [args[0], "--check-proxy"] {
    exit(Proxy.readConfig()?.open() == nil ? 1 : 0)
}
let proxyMode = args.count == 3 && args[2] == "--tab-proxy"
let proxy = proxyMode ? Proxy.readConfig() : nil
if proxyMode && proxy == nil { fail("Invalid proxy settings") }
let online = proxyMode || torMode || (args.count == 3 && args[2] == "--tab-online")
let tabMode = online || (args.count == 3 && args[2] == "--tab")
let maintenance = args.count == 3 && ["snapshot", "restore", "reset", "discard"].contains(args[2])
if tabMode { signal(SIGPIPE, SIG_IGN) }
guard args.count == 1 || tabMode || maintenance || (args.count == 4 && ["resolve", "build", "write", "read"].contains(args[2])) else { fail("Use ./run [--test]") }
let testing = args.count == 4 && !torMode
let builder = testing && ["build", "resolve"].contains(args[2])
let files = FileManager.default
if !builder {
    guard let resources = Bundle.main.resourceURL,
          files.changeCurrentDirectoryPath(resources.path) else { fail("Missing resources") }
}
let disk = args.count == 1
    ? Bundle.main.bundleURL.deletingLastPathComponent().appendingPathComponent("state/profile.raw")
    : URL(fileURLWithPath: args[1])
if args.count == 1 {
    do {
        try files.createDirectory(at: disk.deletingLastPathComponent(), withIntermediateDirectories: true,
                                  attributes: [.posixPermissions: 0o700])
    } catch { fail(String(describing: error)) }
}
func lockProfile() -> Int32 {
    for attempt in 0...30 {
        let handle = open(disk.path + ".lock", O_RDWR | O_CREAT | O_EXLOCK | O_NONBLOCK, 0o600)
        if handle >= 0 || (!tabMode && !maintenance) || errno != EWOULDBLOCK || attempt == 30 { return handle }
        usleep(100_000)
    }
    return -1
}

let fd = lockProfile()
guard fd >= 0 else { fail("Disk unavailable or in use") }
do {
    if maintenance {
        let snapshot = disk.deletingLastPathComponent().appendingPathComponent("snapshot.raw")
        if args[2] == "discard" {
            guard unlink(snapshot.path) == 0 else { fail("Cannot delete snapshot") }
            exit(0)
        }
        let source = args[2] == "snapshot" ? disk :
            (args[2] == "restore" ? snapshot : URL(fileURLWithPath: "profile.raw"))
        let destination = args[2] == "snapshot" ? snapshot : disk
        let temp = destination.deletingLastPathComponent().appendingPathComponent(UUID().uuidString)
        let attributes = try files.attributesOfItem(atPath: source.path)
        guard attributes[.type] as? FileAttributeType == .typeRegular,
              (attributes[.size] as? NSNumber)?.int64Value == 1_073_741_824 else {
            fail("Invalid profile image")
        }
        let image = try FileHandle(forReadingFrom: source)
        try image.seek(toOffset: 1024 + 56) // ext4 superblock magic
        guard try image.read(upToCount: 2) == Data([0x53, 0xef]) else {
            fail("Invalid profile filesystem")
        }
        try image.close()
        do {
            try files.copyItem(at: source, to: temp)
            try files.setAttributes([.posixPermissions: 0o600, .modificationDate: Date()], ofItemAtPath: temp.path)
        } catch {
            try? files.removeItem(at: temp)
            throw error
        }
        guard rename(temp.path, destination.path) == 0 else {
            try? files.removeItem(at: temp)
            fail("Cannot replace profile image")
        }
        exit(0)
    }
    if !builder && !files.fileExists(atPath: disk.path) {
        let temporary = disk.deletingLastPathComponent().appendingPathComponent(UUID().uuidString)
        try files.copyItem(at: URL(fileURLWithPath: "profile.raw"), to: temporary)
        try files.setAttributes([.posixPermissions: 0o600], ofItemAtPath: temporary.path)
        try files.moveItem(at: temporary, to: disk)
    }
    if !builder {
        let attributes = try files.attributesOfItem(atPath: disk.path)
        guard attributes[.type] as? FileAttributeType == .typeRegular,
              (attributes[.size] as? NSNumber)?.int64Value == 1_073_741_824 else {
            fail("Expected a 1 GiB Stealth profile")
        }
    }
    let host = try Host(disk: disk, mode: testing ? args[2] : nil)
    if !testing && !tabMode {
        let app = NSApplication.shared
        app.setActivationPolicy(.regular)
        app.delegate = host
        host.show()
    }
    host.machine.start { result in
        if case .failure(let error) = result { fail(String(describing: error)) }
        if !testing || ["write", "read"].contains(args[2]) { host.connect() }
    }
    withExtendedLifetime(host) {
        if tabMode {
            dispatchMain()
        } else if testing {
            DispatchQueue.main.asyncAfter(deadline: .now() + (args[2] == "build" ? 300 : 40)) { fail("Boot timed out") }
            dispatchMain()
        } else {
            NSApp.run()
        }
    }
} catch { fail(String(describing: error)) }
