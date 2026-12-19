import Foundation

@main
struct TestRelay {
    static func main() {
        for name in ["localhost", "localhost.", "a.local", "a.internal", "127.0.0.1",
                     "10.1.1.1", "0x7f000001", "::1", "a.b\0.org", "a.b\n", "a..b",
                     "bad/@example.org", String(repeating: "a", count: 64) + ".org"] {
            precondition(!WebRelay.allowedName(name), name)
        }
        precondition(WebRelay.allowedName("example.com"))
        precondition(!WebRelay.allowedName("site.i2p"))
        precondition(!WebRelay.allowedName("SITE.I2P", viaTor: true))
        let onion = "2gzyxa5ihm7nsggfxnu52rck2vv4rvmdlkiu3zzui5du4xyclen53wid.onion"
        for name in [onion, onion.uppercased(), "www." + onion] {
            precondition(!WebRelay.allowedName(name))
            precondition(WebRelay.allowedName(name, viaTor: true))
        }
        for name in ["short.onion", "0" + onion.dropFirst(), "a" + onion, onion + ".", "a.local"] {
            precondition(!WebRelay.allowedName(String(name), viaTor: true))
        }
        for ip in ["0.0.0.0","127.0.0.1","10.1.2.3","100.64.1.2","172.16.0.1",
                   "172.31.255.254","192.168.10.1","169.254.169.254","198.18.1.1",
                   "224.0.0.1","255.255.255.255"] {
            precondition(!WebRelay.allowedAddress(in_addr(s_addr: inet_addr(ip))), ip)
        }
        let missing = "/private/tmp/" + UUID().uuidString + "/socks"
        precondition(WebRelay.connectWeb("example.com", 443, torSocket: missing) == nil)
        precondition(WebRelay.connectWeb("example.com", 80, torSocket: "") == nil)
        precondition(WebRelay.connectWeb("example.com", 443, torSocket: String(repeating: "a", count: 110)) == nil)
        print("Relay policy passed")
    }
}
