import SwiftUI
import UIKit
import UniformTypeIdentifiers

/// Flow in the share sheet.
///
/// Share a receipt, a screenshot, a statement or a few words to Flow and this
/// copies it into the App Group container, one folder per share, with a
/// `share.json` written last to say it is complete. It never opens the book
/// and never calls Claude: the app picks the folder up the next time it comes
/// to the front (see `src-tauri/src/shared.rs` and `src/lib/shared.ts`).
///
/// Two things a share can ask for, as the two buttons at the bottom:
/// - **Log it**: Claude reads it as a capture and it lands in the ledger or
///   the Inbox, as the Inbox's Attach does. The main button for pictures and
///   words. Claude decides whether an itemised bill is split into its items.
/// - **Ask Claude**: the files are attached to a new chat in Ask, which can
///   read a statement and offer what to import. The main button for documents.
///
/// An account can be picked for it, from the liquid ones and the
/// liabilities, as the Dashboard groups them; left alone Claude picks it. Advanced, folded away
/// until it is opened, holds Split into items, which makes Claude split the
/// bill one part per line item. Off, Claude decides whether to split it.
final class ShareViewController: UIViewController {
    static let group = "group.com.mohanraj.midas"
    static let scheme = "flowapp"

    private let model = ShareModel()

    override func viewDidLoad() {
        super.viewDidLoad()
        model.finish = { [weak self] opened in self?.finish(open: opened) }
        model.cancel = { [weak self] in
            self?.extensionContext?.cancelRequest(withError: NSError(domain: "flow.share", code: 0))
        }

        let host = UIHostingController(rootView: ShareView(model: model))
        addChild(host)
        host.view.translatesAutoresizingMaskIntoConstraints = false
        view.addSubview(host.view)
        NSLayoutConstraint.activate([
            host.view.leadingAnchor.constraint(equalTo: view.leadingAnchor),
            host.view.trailingAnchor.constraint(equalTo: view.trailingAnchor),
            host.view.topAnchor.constraint(equalTo: view.topAnchor),
            host.view.bottomAnchor.constraint(equalTo: view.bottomAnchor),
        ])
        host.didMove(toParent: self)

        let providers = (extensionContext?.inputItems as? [NSExtensionItem] ?? [])
            .flatMap { $0.attachments ?? [] }
        Task { await model.load(providers) }
    }

    /// Closes the sheet, opening Flow first when asked so the share is taken
    /// in straight away. Opening the containing app isn't something a share
    /// extension is given an API for; the app object is found up the
    /// responder chain instead. If that ever stops working, the share still
    /// waits in the group folder for the next time Flow opens.
    private func finish(open: Bool) {
        if open, let url = URL(string: "\(Self.scheme)://shared") {
            var responder: UIResponder? = self
            while let r = responder {
                if let app = r as? UIApplication {
                    let sel = NSSelectorFromString("openURL:options:completionHandler:")
                    if app.responds(to: sel) {
                        typealias Open = @convention(c) (
                            AnyObject, Selector, URL, NSDictionary, ((Bool) -> Void)?
                        ) -> Void
                        let imp = app.method(for: sel)
                        unsafeBitCast(imp, to: Open.self)(app, sel, url, NSDictionary(), nil)
                    }
                    break
                }
                responder = r.next
            }
        }
        extensionContext?.completeRequest(returningItems: nil)
    }
}

// MARK: - The accounts the app offers

/// The accounts in the catalog the app keeps for Siri in the App Group
/// container (`capture::write_siri_catalog`): the open ones money is paid
/// from, liquid (bank, cash, wallet) and liabilities (credit cards), as the
/// Dashboard groups them, each in the book's order.
struct ShareAccount: Decodable, Identifiable, Hashable {
    let id: String
    let name: String
    let kind: String

    static func load() -> [ShareAccount] {
        struct Catalog: Decodable { let accounts: [ShareAccount] }
        guard let url = FileManager.default
            .containerURL(forSecurityApplicationGroupIdentifier: ShareViewController.group)?
            .appendingPathComponent("Siri/catalog.json"),
            let data = try? Data(contentsOf: url),
            let catalog = try? JSONDecoder().decode(Catalog.self, from: data)
        else { return [] }
        return catalog.accounts.filter { liquid.contains($0.kind) }
            + catalog.accounts.filter { $0.kind == "credit" }
    }

    /// The Dashboard's Liquid: what spending comes straight out of.
    static let liquid: Set<String> = ["bank", "cash", "wallet"]
    var isLiquid: Bool { Self.liquid.contains(kind) }
}

/// The rest of the catalog the share sheet's Advanced options offer: the
/// folders and labels a capture can go into. Written by
/// `capture::siri_catalog`.
struct ShareNamed: Decodable, Identifiable, Hashable {
    let id: String
    let name: String
}

struct ShareCatalog {
    var folders: [ShareNamed] = []
    var labels: [ShareNamed] = []

    static func load() -> ShareCatalog {
        struct Raw: Decodable {
            var folders: [ShareNamed]?
            var labels: [ShareNamed]?
        }
        guard let url = FileManager.default
            .containerURL(forSecurityApplicationGroupIdentifier: ShareViewController.group)?
            .appendingPathComponent("Siri/catalog.json"),
            let data = try? Data(contentsOf: url),
            let raw = try? JSONDecoder().decode(Raw.self, from: data)
        else { return ShareCatalog() }
        return ShareCatalog(folders: raw.folders ?? [], labels: raw.labels ?? [])
    }
}

// MARK: - What was shared

struct SharedThing: Identifiable {
    enum Kind { case picture, document, words }
    let id = UUID()
    let kind: Kind
    /// A file staged in the extension's temporary folder, for pictures and
    /// documents. Nil for words.
    let file: URL?
    let name: String
    let text: String
    var thumbnail: UIImage?
}

@MainActor
final class ShareModel: ObservableObject {
    @Published var things: [SharedThing] = []
    @Published var loading = true
    @Published var note = ""
    /// The account it was paid from, by id. Nil: Claude picks.
    @Published var accountId: String?
    /// Split the bill one part per line item. Off: Claude decides.
    @Published var split = false
    /// Whether there is a bill to split: a picture or a document.
    var canSplit: Bool { things.contains { $0.kind != .words } }
    /// Wait in the Inbox for a look, however sure Claude is.
    @Published var hold = false
    /// The day the money moved, when it isn't the one on the picture.
    @Published var setsDate = false
    @Published var date = Date()
    /// The folder it goes into, by id.
    @Published var folderId: String?
    /// The labels it wears, by id.
    @Published var labelIds: Set<String> = []
    var hasAdvanced: Bool { true }
    let accounts = ShareAccount.load()
    let catalog = ShareCatalog.load()

    static let day: DateFormatter = {
        let f = DateFormatter()
        f.calendar = Calendar(identifier: .gregorian)
        f.locale = Locale(identifier: "en_US_POSIX")
        f.dateFormat = "yyyy-MM-dd"
        return f
    }()
    @Published var saving = false
    @Published var error: String?

    var finish: (Bool) -> Void = { _ in }
    var cancel: () -> Void = {}

    /// Documents read better in Ask; pictures and words are usually something
    /// to log.
    var hasDocuments: Bool { things.contains { $0.kind == .document } }
    var suggestsAsk: Bool { hasDocuments }

    private lazy var staging: URL = {
        let dir = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
        try? FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
        return dir
    }()

    func load(_ providers: [NSItemProvider]) async {
        for provider in providers {
            if let thing = await read(provider) {
                things.append(thing)
            }
        }
        loading = false
        if things.isEmpty {
            error = "Flow can't read what was shared. Try a picture, a PDF, a spreadsheet or some text."
        }
    }

    private func read(_ p: NSItemProvider) async -> SharedThing? {
        // A PDF or a spreadsheet first: a PDF also says it is an image on
        // some apps, and a statement must stay itself.
        let candidates: [UTType?] = [
            UTType.pdf, UTType.commaSeparatedText, UTType.tabSeparatedText, UTType.spreadsheet,
            UTType.json, UTType.html, UTType.xml,
            UTType("org.openxmlformats.spreadsheetml.sheet"),
            UTType("com.microsoft.excel.xls"),
            UTType("org.oasis-open.opendocument.spreadsheet"),
        ]
        let documentTypes = candidates.compactMap { $0 }
        for type in documentTypes where p.hasItemConformingToTypeIdentifier(type.identifier) {
            if let url = await copyFile(p, type: type) {
                return SharedThing(kind: .document, file: url, name: url.lastPathComponent, text: "", thumbnail: nil)
            }
        }

        if p.hasItemConformingToTypeIdentifier(UTType.image.identifier) {
            if let image = await loadImage(p), let url = savePicture(image, named: p.suggestedName) {
                return SharedThing(
                    kind: .picture, file: url, name: url.lastPathComponent, text: "",
                    thumbnail: image.preparingThumbnail(of: CGSize(width: 120, height: 120)))
            }
        }

        if p.hasItemConformingToTypeIdentifier(UTType.url.identifier),
           !p.hasItemConformingToTypeIdentifier(UTType.fileURL.identifier),
           let url = try? await p.loadItem(forTypeIdentifier: UTType.url.identifier) as? URL {
            return SharedThing(kind: .words, file: nil, name: url.absoluteString, text: url.absoluteString)
        }

        if p.hasItemConformingToTypeIdentifier(UTType.plainText.identifier),
           let text = try? await p.loadItem(forTypeIdentifier: UTType.plainText.identifier) as? String,
           !text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty {
            return SharedThing(kind: .words, file: nil, name: text, text: text)
        }

        // Any other file is handed to Ask, which says if it can't read it.
        if p.hasItemConformingToTypeIdentifier(UTType.data.identifier),
           let url = await copyFile(p, type: .data) {
            return SharedThing(kind: .document, file: url, name: url.lastPathComponent, text: "", thumbnail: nil)
        }
        return nil
    }

    /// Copies a file out of the provider before its own copy goes away.
    private func copyFile(_ p: NSItemProvider, type: UTType) async -> URL? {
        let staging = self.staging
        return await withCheckedContinuation { done in
            _ = p.loadFileRepresentation(forTypeIdentifier: type.identifier) { url, _ in
                guard let url else { return done.resume(returning: nil) }
                var name = url.lastPathComponent
                if (name as NSString).pathExtension.isEmpty, let ext = type.preferredFilenameExtension {
                    name += ".\(ext)"
                }
                let dst = ShareModel.unique(in: staging, name: name)
                do {
                    try FileManager.default.copyItem(at: url, to: dst)
                    done.resume(returning: dst)
                } catch {
                    done.resume(returning: nil)
                }
            }
        }
    }

    private func loadImage(_ p: NSItemProvider) async -> UIImage? {
        if p.canLoadObject(ofClass: UIImage.self) {
            let image: UIImage? = await withCheckedContinuation { done in
                _ = p.loadObject(ofClass: UIImage.self) { obj, _ in done.resume(returning: obj as? UIImage) }
            }
            if let image { return image }
        }
        let item = try? await p.loadItem(forTypeIdentifier: UTType.image.identifier)
        if let image = item as? UIImage { return image }
        if let data = item as? Data { return UIImage(data: data) }
        if let url = item as? URL, let data = try? Data(contentsOf: url) { return UIImage(data: data) }
        return nil
    }

    /// Pictures go to Claude as JPEG (a HEIC photo can't be read), no longer
    /// than 2000 points on the long side: plenty for a receipt, and well
    /// under the request limit once it is base64.
    private func savePicture(_ image: UIImage, named: String?) -> URL? {
        let longest = max(image.size.width, image.size.height)
        var picture = image
        if longest > 2000 {
            let scale = 2000 / longest
            let size = CGSize(width: image.size.width * scale, height: image.size.height * scale)
            let format = UIGraphicsImageRendererFormat()
            format.scale = 1
            picture = UIGraphicsImageRenderer(size: size, format: format).image { _ in
                image.draw(in: CGRect(origin: .zero, size: size))
            }
        }
        guard let data = picture.jpegData(compressionQuality: 0.85) else { return nil }
        let base = ((named ?? "") as NSString).deletingPathExtension
        let dst = Self.unique(in: staging, name: "\(base.isEmpty ? "Picture" : base).jpg")
        return (try? data.write(to: dst)) != nil ? dst : nil
    }

    nonisolated static func unique(in dir: URL, name: String) -> URL {
        let clean = name.replacingOccurrences(of: "/", with: "-").replacingOccurrences(of: ":", with: "-")
        let stem = (clean as NSString).deletingPathExtension
        let ext = (clean as NSString).pathExtension
        var candidate = dir.appendingPathComponent(clean)
        var n = 2
        while FileManager.default.fileExists(atPath: candidate.path) {
            candidate = dir.appendingPathComponent(ext.isEmpty ? "\(stem) \(n)" : "\(stem) \(n).\(ext)")
            n += 1
        }
        return candidate
    }

    /// Writes the share into the group folder and closes the sheet.
    func send(intent: String) {
        guard !saving else { return }
        saving = true
        do {
            try write(intent: intent)
            finish(true)
        } catch {
            saving = false
            self.error = "It couldn't be saved for Flow: \(error.localizedDescription)"
        }
    }

    private func write(intent: String) throws {
        guard let group = FileManager.default.containerURL(
            forSecurityApplicationGroupIdentifier: ShareViewController.group)
        else {
            throw NSError(domain: "flow.share", code: 1, userInfo: [
                NSLocalizedDescriptionKey: "Flow's shared folder isn't available. Open Flow once, then try again.",
            ])
        }
        let fm = FileManager.default
        let id = "\(Int(Date().timeIntervalSince1970 * 1000))-\(UUID().uuidString.prefix(8))"
        let dir = group.appendingPathComponent("Shared", isDirectory: true).appendingPathComponent(id, isDirectory: true)
        try fm.createDirectory(at: dir, withIntermediateDirectories: true)

        var files: [String] = []
        for thing in things {
            guard let src = thing.file else { continue }
            let dst = Self.unique(in: dir, name: src.lastPathComponent)
            try fm.copyItem(at: src, to: dst)
            files.append(dst.lastPathComponent)
        }
        let words = things.filter { $0.kind == .words }.map(\.text).joined(separator: "\n\n")
        let manifest: [String: Any] = [
            "id": id,
            "at": ISO8601DateFormatter().string(from: Date()),
            "intent": intent,
            "note": note.trimmingCharacters(in: .whitespacesAndNewlines),
            "account": accounts.first { $0.id == accountId }?.name ?? "",
            "split": split && canSplit,
            "when": setsDate ? Self.day.string(from: date) : "",
            "hold": hold,
            "folderId": folderId ?? "",
            "labelIds": Array(labelIds),
            "text": words,
            "files": files,
        ]
        let data = try JSONSerialization.data(withJSONObject: manifest, options: [.prettyPrinted])
        // Last, and whole: a folder without it is a share still being written.
        try data.write(to: dir.appendingPathComponent("share.json"), options: .atomic)
        try? fm.removeItem(at: staging)
    }
}

// MARK: - The sheet

struct ShareView: View {
    @ObservedObject var model: ShareModel
    @FocusState private var noteFocused: Bool
    @State private var advancedOpen = false

    /// What is set inside Advanced, said on its row while it is folded.
    private var advancedSummary: String? {
        var said: [String] = []
        if model.hold { said.append("Hold") }
        if model.setsDate { said.append(model.date.formatted(.dateTime.day().month(.abbreviated))) }
        if model.split && model.canSplit { said.append("Split into items") }
        if let f = model.catalog.folders.first(where: { $0.id == model.folderId }) { said.append(f.name) }
        if !model.labelIds.isEmpty { said.append(model.labelIds.count == 1 ? "1 label" : "\(model.labelIds.count) labels") }
        return said.isEmpty ? nil : said.joined(separator: " · ")
    }

    var body: some View {
        NavigationStack {
            Form {
                if model.loading {
                    Section {
                        HStack(spacing: 12) {
                            ProgressView()
                            Text("Reading what was shared…").foregroundStyle(.secondary)
                        }
                    }
                } else {
                    if !model.things.isEmpty {
                        Section {
                            ForEach(model.things) { thing in row(thing) }
                        }
                        Section {
                            TextField("Add a note (optional)", text: $model.note, axis: .vertical)
                                .lineLimit(1...4)
                                .focused($noteFocused)
                            if !model.accounts.isEmpty {
                                Picker(selection: $model.accountId) {
                                    Text("Let Claude pick").tag(String?.none)
                                    // As the Dashboard has them: Liquid, then
                                    // Liabilities.
                                    Section("Liquid") {
                                        ForEach(model.accounts.filter(\.isLiquid)) { account in
                                            Text(account.name).tag(Optional(account.id))
                                        }
                                    }
                                    Section("Liabilities") {
                                        ForEach(model.accounts.filter { !$0.isLiquid }) { account in
                                            Text(account.name).tag(Optional(account.id))
                                        }
                                    }
                                } label: {
                                    Label("Account", systemImage: "creditcard")
                                }
                                .pickerStyle(.menu)
                            }
                        } footer: {
                            Text("Anything Claude should know: who it was with, what it was for.")
                        }
                        if model.hasAdvanced {
                            Section {
                                DisclosureGroup(isExpanded: $advancedOpen) {
                                    advanced
                                } label: {
                                    HStack {
                                        Text("Advanced")
                                        Spacer()
                                        if !advancedOpen, let summary = advancedSummary {
                                            Text(summary).foregroundStyle(.secondary).lineLimit(1)
                                        }
                                    }
                                }
                            }
                        }
                    }
                    if let error = model.error {
                        Section {
                            Label(error, systemImage: "exclamationmark.triangle")
                                .foregroundStyle(.red)
                        }
                    }
                }
            }
            .navigationTitle("flow")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) {
                    Button("Cancel") { model.cancel() }
                }
            }
            .safeAreaInset(edge: .bottom, spacing: 0) {
                if !model.loading && !model.things.isEmpty {
                    actions
                }
            }
            .disabled(model.saving)
        }
    }

    /// Inside Advanced: what Claude can't tell from a picture.
    @ViewBuilder
    private var advanced: some View {
        Toggle(isOn: $model.hold) {
            Label("Hold for review", systemImage: "eye")
        }
        Toggle(isOn: $model.setsDate.animation()) {
            Label("Set the date", systemImage: "calendar")
        }
        if model.setsDate {
            DatePicker("Paid on", selection: $model.date, in: ...Date(), displayedComponents: .date)
        }
        if model.canSplit {
            Toggle(isOn: $model.split) {
                Label("Split into items", systemImage: "list.bullet.rectangle")
            }
        }
        if !model.catalog.folders.isEmpty {
            Picker(selection: $model.folderId) {
                Text("None").tag(String?.none)
                ForEach(model.catalog.folders) { folder in
                    Text(folder.name).tag(Optional(folder.id))
                }
            } label: {
                Label("Folder", systemImage: "folder")
            }
            .pickerStyle(.menu)
        }
        if !model.catalog.labels.isEmpty {
            NavigationLink {
                LabelsView(model: model)
            } label: {
                LabeledContent {
                    Text(labelSummary).lineLimit(1)
                } label: {
                    Label("Labels", systemImage: "tag")
                }
            }
        }
    }

    private var labelSummary: String {
        let names = model.catalog.labels.filter { model.labelIds.contains($0.id) }.map(\.name)
        return names.isEmpty ? "None" : names.joined(separator: ", ")
    }

    /// The main button on top, the other under it, both full width: Log it
    /// leads for pictures and words, Ask Claude for documents.
    private var actions: some View {
        let log = (title: "Log it", symbol: "sparkles", intent: "log")
        let ask = (title: "Ask Claude", symbol: "bubble.left.and.text.bubble.right", intent: "ask")
        let (primary, secondary) = model.suggestsAsk ? (ask, log) : (log, ask)
        return VStack(spacing: 10) {
            button(primary.title, primary.symbol, primary.intent, primary: true)
            button(secondary.title, secondary.symbol, secondary.intent, primary: false)
        }
        .padding(.horizontal, 20)
        .padding(.top, 12)
        .padding(.bottom, 8)
    }

    @ViewBuilder
    private func button(_ title: String, _ symbol: String, _ intent: String, primary: Bool) -> some View {
        let b = Button {
            noteFocused = false
            model.send(intent: intent)
        } label: {
            Label(title, systemImage: symbol)
            .font(.body.weight(.semibold))
            .frame(maxWidth: .infinity)
            .padding(.vertical, 6)
        }
        .controlSize(.large)
        if #available(iOS 26, *) {
            if primary { b.buttonStyle(.glassProminent) } else { b.buttonStyle(.glass) }
        } else {
            if primary { b.buttonStyle(.borderedProminent) } else { b.buttonStyle(.bordered) }
        }
    }

    @ViewBuilder
    private func row(_ thing: SharedThing) -> some View {
        HStack(spacing: 12) {
            if let thumb = thing.thumbnail {
                Image(uiImage: thumb)
                    .resizable()
                    .scaledToFill()
                    .frame(width: 44, height: 44)
                    .clipShape(RoundedRectangle(cornerRadius: 8, style: .continuous))
            } else {
                Image(systemName: icon(thing))
                    .font(.system(size: 20))
                    .foregroundStyle(.secondary)
                    .frame(width: 44, height: 44)
                    .background(Color(.secondarySystemFill), in: RoundedRectangle(cornerRadius: 8, style: .continuous))
            }
            Text(thing.name)
                .lineLimit(2)
                .font(.subheadline)
        }
    }

    private func icon(_ thing: SharedThing) -> String {
        switch thing.kind {
        case .picture: return "photo"
        case .words: return "text.quote"
        case .document:
            let ext = (thing.name as NSString).pathExtension.lowercased()
            return ext == "pdf" ? "doc.richtext" : "tablecells"
        }
    }
}

// MARK: - Advanced pages

/// The labels a capture wears, ticked from the book's own.
struct LabelsView: View {
    @ObservedObject var model: ShareModel

    var body: some View {
        List(model.catalog.labels) { label in
            Button {
                if model.labelIds.contains(label.id) {
                    model.labelIds.remove(label.id)
                } else {
                    model.labelIds.insert(label.id)
                }
            } label: {
                HStack {
                    Text(label.name).foregroundStyle(.primary)
                    Spacer()
                    if model.labelIds.contains(label.id) {
                        Image(systemName: "checkmark").foregroundStyle(.tint)
                    }
                }
            }
        }
        .navigationTitle("Labels")
        .navigationBarTitleDisplayMode(.inline)
    }
}
