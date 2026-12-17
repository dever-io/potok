import Foundation
import Security

// The secret crosses stdin/stdout, never the command line or environment.
guard CommandLine.arguments.count == 3 else { exit(2) }
let account = CommandLine.arguments[2]
guard account.range(of: "^[a-f0-9]{32}$", options: .regularExpression) != nil else { exit(2) }
var query: [String: Any] = [
    kSecClass as String: kSecClassGenericPassword,
    kSecAttrService as String: "local.potok.workspace.webhook",
    kSecAttrAccount as String: account
]
switch CommandLine.arguments[1] {
case "store":
    let payload = FileHandle.standardInput.readDataToEndOfFile()
    guard !payload.isEmpty && payload.count <= 16384 else { exit(2) }
    query[kSecValueData as String] = payload
    let fields = try? JSONSerialization.jsonObject(with: payload) as? [String: Any]
    query[kSecAttrLabel as String] = fields?["key"] == nil ? "Поток · вебхук" : "Поток · резерв"
    guard SecItemAdd(query as CFDictionary, nil) == errSecSuccess else { exit(1) }
case "read":
    query[kSecReturnData as String] = true
    var item: CFTypeRef?
    guard SecItemCopyMatching(query as CFDictionary, &item) == errSecSuccess,
          let bytes = item as? Data else { exit(1) }
    FileHandle.standardOutput.write(bytes)
case "remove":
    let status = SecItemDelete(query as CFDictionary)
    guard status == errSecSuccess || status == errSecItemNotFound else { exit(1) }
default:
    exit(2)
}
