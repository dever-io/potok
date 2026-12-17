import Cocoa
import Foundation

let appURL = Bundle.main.bundleURL
let bundled = appURL.appendingPathComponent("Contents/MacOS/node")
let standalone = FileManager.default.isExecutableFile(atPath: bundled.path)
let project = standalone ? appURL.appendingPathComponent("Contents/Resources") : appURL.deletingLastPathComponent()
let support = FileManager.default.urls(for:.applicationSupportDirectory, in:.userDomainMask)[0].appendingPathComponent("Potok")
let storage = standalone ? support : project.appendingPathComponent(".data")
let server = Process()
let smoke = CommandLine.arguments.contains("--check")
let port = smoke ? Int.random(in: 48000...59000) : 4317
let home = URL(string: "http://127.0.0.1:\(port)/")!

// The URL may originate on any website. It can open a preview, never authorize
// a run or choose a host, port, command, project or local file.
func invitationPreview(_ url: URL) -> URL? {
    let prefix = "potok-workspace://invite/#run="
    guard url.absoluteString.hasPrefix(prefix) else { return nil }
    let code = String(url.absoluteString.dropFirst(prefix.count))
    guard code.utf8.count == 87,
          code.range(of: #"^[A-Za-z0-9_-]{43}\.[A-Za-z0-9_-]{43}$"#, options: .regularExpression) != nil
    else { return nil }
    return URL(string: home.absoluteString + "#run=" + code)
}

func ready() -> Bool {
    let probe = Process()
    probe.executableURL = URL(fileURLWithPath: "/usr/bin/curl")
    probe.arguments = ["--noproxy", "*", "--silent", "--max-time", "1", home.absoluteString + "health"]
    let pipe = Pipe()
    probe.standardOutput = pipe
    do { try probe.run() } catch { return false }
    let body = pipe.fileHandleForReading.readDataToEndOfFile()
    probe.waitUntilExit()
    return probe.terminationStatus == 0 && String(data:body, encoding:.utf8) == "potok-local"
}

func fail(_ text:String) -> Never {
    if smoke { print(text); exit(1) }
    let alert = NSAlert()
    alert.messageText = "Не удалось открыть «Поток»"
    alert.informativeText = text
    alert.runModal()
    exit(1)
}

func start() {
    if ready() { return }
    let fm = FileManager.default
    guard fm.fileExists(atPath:project.appendingPathComponent("server/index.mjs").path),
          fm.fileExists(atPath:project.appendingPathComponent("dist/index.html").path) else {
        fail("Оставьте приложение в папке taskaimanager рядом с папками server и dist.")
    }
    guard let node = [bundled.path, "/opt/homebrew/bin/node","/usr/local/bin/node"].first(where:{fm.isExecutableFile(atPath:$0)}) else {
        fail("Не найден Node.js. Установите Node.js 22.13 или новее.")
    }
    server.executableURL = URL(fileURLWithPath:node)
    server.currentDirectoryURL = project
    server.arguments = ["server/index.mjs"]
    var environment = ProcessInfo.processInfo.environment
    environment["PORT"] = String(port)
    environment["POTOK_DATA"] = smoke ? FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString).path : storage.path
    environment["NODE_ENV"] = "production"
    server.environment = environment
    server.standardOutput = FileHandle.nullDevice
    server.standardError = FileHandle.nullDevice
    do { try server.run() } catch { fail("Не удалось запустить Node.js.") }
    for _ in 0..<40 {
        Thread.sleep(forTimeInterval:0.15)
        if ready() { return }
        if !server.isRunning { break }
    }
    if server.isRunning { server.terminate() }
    fail("Проверьте, что порт 4317 свободен и приложение находится в папке проекта.")
}

class Delegate: NSObject, NSApplicationDelegate {
    var item:NSStatusItem!
    private var pending: URL?
    private var started = false
    func application(_ application: NSApplication, open urls: [URL]) {
        guard urls.count == 1, let preview = invitationPreview(urls[0]) else { return }
        if started { NSWorkspace.shared.open(preview) }
        else { pending = preview }
    }
    func applicationDidFinishLaunching(_ notification:Notification) {
        start()
        item = NSStatusBar.system.statusItem(withLength:NSStatusItem.variableLength)
        item.button?.image = NSImage(systemSymbolName:"point.3.connected.trianglepath.dotted", accessibilityDescription:"Поток")
        if item.button?.image == nil { item.button?.title = "Поток" }
        item.button?.toolTip = "Поток"
        let menu=NSMenu()
        let board=menu.addItem(withTitle:"Открыть «Поток»",action:#selector(show),keyEquivalent:"")
        board.target=self
        menu.addItem(.separator())
        let exit=menu.addItem(withTitle:server.isRunning ? "Остановить сервер и выйти" : "Закрыть меню «Поток»",action:#selector(quit),keyEquivalent:"")
        exit.target=self
        item.menu=menu
        started = true
        NSWorkspace.shared.open(pending ?? home)
        pending = nil
    }
    func applicationShouldHandleReopen(_ sender:NSApplication,hasVisibleWindows flag:Bool)->Bool{
        show()
        return true
    }
    @objc func show(){ NSWorkspace.shared.open(home) }
    @objc func quit(){ NSApp.terminate(nil) }
    func applicationWillTerminate(_ notification:Notification) {
        if server.isRunning { server.terminate() }
    }
}
if smoke {
    let key = String(repeating: "A", count: 43)
    let valid = "potok-workspace://invite/#run=\(key).\(key)"
    guard invitationPreview(URL(string: valid)!)?.absoluteString == home.absoluteString + "#run=\(key).\(key)",
          invitationPreview(URL(string: valid + "&start=true")!) == nil,
          invitationPreview(URL(string: valid.replacingOccurrences(of: "invite/", with: "other/"))!) == nil,
          invitationPreview(URL(string: "potok-workspace://invite/#run=short")!) == nil
    else { fail("Ошибка проверки приглашений") }
    start()
    print("Поток · OK")
    if server.isRunning {server.terminate();server.waitUntilExit() ; if let dir=server.environment?["POTOK_DATA"] {try? FileManager.default.removeItem(atPath:dir)}}
    exit(0)
}
let app=NSApplication.shared
let delegate=Delegate()
app.delegate=delegate
app.setActivationPolicy(.accessory)
app.run()
