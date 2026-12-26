import Capacitor
import SQLite3

@objc(BookController)
class BookController: CAPBridgeViewController {
    private let storage = BookStoragePlugin()

    func requestEntry() {
        storage.shortcut = true
        bridge?.eval(js: "window.onBookResume && window.onBookResume()")
    }

    override func capacitorDidLoad() {
        bridge?.registerPluginInstance(storage)
    }
}

@objc(BookStoragePlugin)
public class BookStoragePlugin: CAPPlugin, CAPBridgedPlugin {
    public let identifier = "BookStoragePlugin"
    public let jsName = "BookStorage"
    public let pluginMethods: [CAPPluginMethod] = [
        CAPPluginMethod(name: "takeAction", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "read", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "write", returnType: CAPPluginReturnPromise)
    ]
    var shortcut = false
    @objc func takeAction(_ call: CAPPluginCall) {
        DispatchQueue.main.async {
            call.resolve(["entry":self.shortcut])
            self.shortcut = false
        }
    }

    private let queue = DispatchQueue(label: "book.sqlite")
    private enum Failure: Error { case database, stale }

    private func run(_ call: CAPPluginCall, write: Bool) {
        queue.async {
            do {
                let dir = try FileManager.default.url(for: .applicationSupportDirectory,
                    in: .userDomainMask, appropriateFor: nil, create: true)
                var db: OpaquePointer?
                defer { sqlite3_close(db) }
                guard sqlite3_open(dir.appendingPathComponent("moneybook.sqlite").path, &db) == SQLITE_OK
                    else { throw Failure.database }
                func query(_ sql: String, _ args: [String] = []) throws -> [String:String] {
                    var stmt: OpaquePointer?
                    defer { sqlite3_finalize(stmt) }
                    guard sqlite3_prepare_v2(db, sql, -1, &stmt, nil) == SQLITE_OK else { throw Failure.database }
                    for (index, arg) in args.enumerated() {
                        guard sqlite3_bind_text(stmt, Int32(index+1), arg, -1,
                            unsafeBitCast(-1, to: sqlite3_destructor_type.self)) == SQLITE_OK else { throw Failure.database }
                    }
                    var result = [String:String]()
                    var status = sqlite3_step(stmt)
                    while status == SQLITE_ROW {
                        result[String(cString: sqlite3_column_text(stmt,0))] = String(cString: sqlite3_column_text(stmt,1))
                        status = sqlite3_step(stmt)
                    }
                    guard status == SQLITE_DONE else { throw Failure.database }
                    return result
                }
                _ = try query("CREATE TABLE IF NOT EXISTS records(k TEXT PRIMARY KEY,v TEXT NOT NULL)")
                if !write {
                    call.resolve(["records":try query("SELECT k,v FROM records")])
                    return
                }
                guard let values = call.getObject("values") as? [String:String],
                      let remove = call.getArray("remove", String.self),
                      let expected = call.getInt("expected") else { throw Failure.database }
                _ = try query("BEGIN IMMEDIATE")
                let rev = try query("SELECT k,v FROM records WHERE k='rev'")["rev"] ?? "0"
                guard expected == -1 || String(expected) == rev else { throw Failure.stale }
                for key in remove { _ = try query("DELETE FROM records WHERE k=?", [key]) }
                for (key,value) in values {
                    _ = try query("INSERT OR REPLACE INTO records VALUES(?,?)", [key,value])
                }
                _ = try query("COMMIT")
                call.resolve()
            } catch Failure.stale { call.reject("另一窗口已修改账本，请刷新后再试") }
            catch { call.reject("本机 SQLite 读写失败") }
        }
    }
    @objc func read(_ call: CAPPluginCall) { run(call, write:false) }
    @objc func write(_ call: CAPPluginCall) { run(call, write:true) }
}
