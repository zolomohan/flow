import PhotosUI
import Tauri
import UIKit
import UniformTypeIdentifiers

/// Where the page's paperclip is, so the choice sheet points at it on iPad.
struct PickAttachmentsArgs: Decodable {
  /// `camera`, `photos` or `files` to go straight there; left out, iOS's
  /// choice sheet asks.
  let source: String?
  let x: Double?
  let y: Double?
  let width: Double?
  let height: Double?
}

/// The paperclip's choices, iOS's own way: take a photo, pick from Photos,
/// or choose a file. Whatever is picked is copied into the app's temporary
/// folder and handed back as paths, which is what a chat attaches.
final class AttachPicker: NSObject, UIImagePickerControllerDelegate, UINavigationControllerDelegate,
  PHPickerViewControllerDelegate, UIDocumentPickerDelegate
{
  private let finish: ([String]) -> Void
  private var done = false

  init(finish: @escaping ([String]) -> Void) {
    self.finish = finish
  }

  private func end(_ paths: [String]) {
    guard !done else { return }
    done = true
    DispatchQueue.main.async { self.finish(paths) }
  }

  /// A fresh folder of its own under the temporary directory.
  private static func folder() -> URL {
    let dir = FileManager.default.temporaryDirectory
      .appendingPathComponent("attachments", isDirectory: true)
      .appendingPathComponent(UUID().uuidString, isDirectory: true)
    try? FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
    return dir
  }

  private static func stamp() -> String {
    let f = DateFormatter()
    f.dateFormat = "yyyy-MM-dd 'at' HH.mm.ss"
    return f.string(from: Date())
  }

  /// An image as a JPEG on disk (HEIC and the like are not read everywhere).
  private static func save(_ image: UIImage, name: String) -> String? {
    guard let data = image.jpegData(compressionQuality: 0.85) else { return nil }
    let url = folder().appendingPathComponent(name)
    do {
      try data.write(to: url)
      return url.path
    } catch {
      return nil
    }
  }

  private func open(_ source: String, from top: UIViewController) {
    switch source {
    case "camera" where UIImagePickerController.isSourceTypeAvailable(.camera):
      let camera = UIImagePickerController()
      camera.sourceType = .camera
      camera.delegate = self
      top.present(camera, animated: true)
    case "photos":
      if #available(iOS 14.0, *) {
        var config = PHPickerConfiguration()
        config.filter = .images
        config.selectionLimit = 0
        let picker = PHPickerViewController(configuration: config)
        picker.delegate = self
        top.present(picker, animated: true)
      } else {
        let library = UIImagePickerController()
        library.sourceType = .photoLibrary
        library.delegate = self
        top.present(library, animated: true)
      }
    case "files":
      let types: [UTType] = [
        .pdf, .commaSeparatedText, .tabSeparatedText, .plainText, .image, .spreadsheet, .json,
        .html, .xml, .data,
      ]
      let files = UIDocumentPickerViewController(forOpeningContentTypes: types, asCopy: true)
      files.allowsMultipleSelection = true
      files.delegate = self
      top.present(files, animated: true)
    default:
      end([])
    }
  }

  func present(source: String?, from top: UIViewController, anchor: CGRect, in view: UIView) {
    if let source = source { return open(source, from: top) }
    let sheet = UIAlertController(title: nil, message: nil, preferredStyle: .actionSheet)
    if UIImagePickerController.isSourceTypeAvailable(.camera) {
      sheet.addAction(UIAlertAction(title: "Take Photo", style: .default) { [weak self] _ in
        self?.open("camera", from: top)
      })
    }
    sheet.addAction(UIAlertAction(title: "Photo Library", style: .default) { [weak self] _ in
      self?.open("photos", from: top)
    })
    sheet.addAction(UIAlertAction(title: "Choose File", style: .default) { [weak self] _ in
      self?.open("files", from: top)
    })
    sheet.addAction(UIAlertAction(title: "Cancel", style: .cancel) { [weak self] _ in self?.end([]) })
    if let pop = sheet.popoverPresentationController {
      pop.sourceView = view
      pop.sourceRect = anchor
    }
    top.present(sheet, animated: true)
  }

  // MARK: Camera (and the library before iOS 14)

  func imagePickerController(
    _ picker: UIImagePickerController, didFinishPickingMediaWithInfo info: [UIImagePickerController.InfoKey: Any]
  ) {
    let image = (info[.editedImage] ?? info[.originalImage]) as? UIImage
    picker.dismiss(animated: true)
    let path = image.flatMap { AttachPicker.save($0, name: "Photo \(AttachPicker.stamp()).jpg") }
    end(path.map { [$0] } ?? [])
  }

  func imagePickerControllerDidCancel(_ picker: UIImagePickerController) {
    picker.dismiss(animated: true)
    end([])
  }

  // MARK: Photos

  @available(iOS 14.0, *)
  func picker(_ picker: PHPickerViewController, didFinishPicking results: [PHPickerResult]) {
    picker.dismiss(animated: true)
    if results.isEmpty { return end([]) }
    let group = DispatchGroup()
    var paths = [String?](repeating: nil, count: results.count)
    let stamp = AttachPicker.stamp()
    for (i, result) in results.enumerated() {
      let provider = result.itemProvider
      guard provider.canLoadObject(ofClass: UIImage.self) else { continue }
      group.enter()
      provider.loadObject(ofClass: UIImage.self) { object, _ in
        if let image = object as? UIImage {
          let name = results.count == 1 ? "Photo \(stamp).jpg" : "Photo \(stamp) \(i + 1).jpg"
          paths[i] = AttachPicker.save(image, name: name)
        }
        group.leave()
      }
    }
    group.notify(queue: .main) { [weak self] in self?.end(paths.compactMap { $0 }) }
  }

  // MARK: Files

  func documentPicker(_ controller: UIDocumentPickerViewController, didPickDocumentsAt urls: [URL]) {
    // Copies already (`asCopy`), but in a folder iOS may clear: moved into
    // our own so they are there when the question is sent.
    let dir = AttachPicker.folder()
    let paths = urls.compactMap { url -> String? in
      let to = dir.appendingPathComponent(url.lastPathComponent)
      do {
        try? FileManager.default.removeItem(at: to)
        try FileManager.default.copyItem(at: url, to: to)
        return to.path
      } catch {
        return url.path
      }
    }
    end(paths)
  }

  func documentPickerWasCancelled(_ controller: UIDocumentPickerViewController) {
    end([])
  }
}
