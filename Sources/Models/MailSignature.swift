import AppKit
import Foundation
import UniformTypeIdentifiers

enum SignatureEditorMode: String, Codable, CaseIterable, Identifiable, Sendable {
    case visual
    case html

    var id: String { rawValue }

    var title: String {
        switch self {
        case .visual: "Visual"
        case .html: "HTML"
        }
    }
}

enum SignatureFont: String, Codable, CaseIterable, Identifiable, Sendable {
    case arial
    case helvetica
    case verdana
    case tahoma
    case trebuchet
    case georgia
    case times
    case palatino
    case courier
    case lucida

    var id: String { rawValue }

    var title: String {
        switch self {
        case .arial: "Arial"
        case .helvetica: "Helvetica"
        case .verdana: "Verdana"
        case .tahoma: "Tahoma"
        case .trebuchet: "Trebuchet"
        case .georgia: "Georgia"
        case .times: "Times"
        case .palatino: "Palatino"
        case .courier: "Courier"
        case .lucida: "Lucida"
        }
    }

    var css: String {
        switch self {
        case .arial: "Arial, Helvetica, sans-serif"
        case .helvetica: "Helvetica, Arial, sans-serif"
        case .verdana: "Verdana, Geneva, sans-serif"
        case .tahoma: "Tahoma, Verdana, sans-serif"
        case .trebuchet: "'Trebuchet MS', Helvetica, sans-serif"
        case .georgia: "Georgia, 'Times New Roman', serif"
        case .times: "'Times New Roman', Times, serif"
        case .palatino: "Palatino, 'Palatino Linotype', serif"
        case .courier: "'Courier New', Courier, monospace"
        case .lucida: "'Lucida Sans Unicode', 'Lucida Grande', sans-serif"
        }
    }
}

enum SignatureAlign: String, Codable, CaseIterable, Identifiable, Sendable {
    case left, center, right

    var id: String { rawValue }
    var title: String {
        switch self {
        case .left: "Left"
        case .center: "Center"
        case .right: "Right"
        }
    }

    var css: String { rawValue }
}

enum SignatureBlockKind: String, Codable, CaseIterable, Identifiable, Sendable {
    case text
    case image
    case contact
    case grid
    case divider
    case spacer
    case social
    case button
    case disclaimer
    case html

    var id: String { rawValue }

    var title: String {
        switch self {
        case .text: "Text"
        case .image: "Image"
        case .contact: "Contact"
        case .grid: "Grid"
        case .divider: "Divider"
        case .spacer: "Spacer"
        case .social: "Social"
        case .button: "Button"
        case .disclaimer: "Disclaimer"
        case .html: "HTML"
        }
    }

    var systemImage: String {
        switch self {
        case .text: "textformat"
        case .image: "photo"
        case .contact: "person.text.rectangle"
        case .grid: "square.grid.2x2"
        case .divider: "minus"
        case .spacer: "arrow.up.and.down"
        case .social: "link"
        case .button: "capsule.fill"
        case .disclaimer: "info.circle"
        case .html: "chevron.left.forwardslash.chevron.right"
        }
    }

    var dragToken: String { "z8l.sig.\(rawValue)" }

    static func from(dragToken: String) -> SignatureBlockKind? {
        guard dragToken.hasPrefix("z8l.sig.") else { return nil }
        return SignatureBlockKind(rawValue: String(dragToken.dropFirst("z8l.sig.".count)))
    }
}

enum SignatureTextRole: String, Codable, CaseIterable, Identifiable, Sendable {
    case name, title, company, email, custom

    var id: String { rawValue }
    var title: String {
        switch self {
        case .name: "Name"
        case .title: "Title"
        case .company: "Company"
        case .email: "Email"
        case .custom: "Custom"
        }
    }
}

enum SignatureContactKind: String, Codable, CaseIterable, Identifiable, Sendable {
    case phone, email, website, address, custom

    var id: String { rawValue }
    var title: String {
        switch self {
        case .phone: "Phone"
        case .email: "Email"
        case .website: "Website"
        case .address: "Address"
        case .custom: "Custom"
        }
    }

    var prefix: String {
        switch self {
        case .phone: "P"
        case .email: "E"
        case .website: "W"
        case .address: "A"
        case .custom: ""
        }
    }
}

enum SignatureContactLayout: String, Codable, CaseIterable, Identifiable, Sendable {
    case stacked, inline

    var id: String { rawValue }
    var title: String {
        switch self {
        case .stacked: "Stacked"
        case .inline: "Inline"
        }
    }
}

enum SignatureDividerStyle: String, Codable, CaseIterable, Identifiable, Sendable {
    case solid, dashed, dotted

    var id: String { rawValue }
    var title: String { rawValue.capitalized }
}

enum SignatureSocialNetwork: String, Codable, CaseIterable, Identifiable, Sendable {
    case linkedin, x, github, instagram, facebook, youtube, dribble, website

    var id: String { rawValue }

    var title: String {
        switch self {
        case .linkedin: "LinkedIn"
        case .x: "X"
        case .github: "GitHub"
        case .instagram: "Instagram"
        case .facebook: "Facebook"
        case .youtube: "YouTube"
        case .dribble: "Dribbble"
        case .website: "Web"
        }
    }

    var hex: String {
        switch self {
        case .linkedin: "#0A66C2"
        case .x: "#111111"
        case .github: "#24292F"
        case .instagram: "#E1306C"
        case .facebook: "#1877F2"
        case .youtube: "#FF0000"
        case .dribble: "#EA4C89"
        case .website: "#2563EB"
        }
    }
}

struct SignatureContactField: Identifiable, Codable, Equatable, Sendable {
    var id: UUID
    var kind: SignatureContactKind
    var value: String
    var enabled: Bool

    init(
        id: UUID = UUID(),
        kind: SignatureContactKind,
        value: String = "",
        enabled: Bool = true
    ) {
        self.id = id
        self.kind = kind
        self.value = value
        self.enabled = enabled
    }
}

struct SignatureSocialLink: Identifiable, Codable, Equatable, Sendable {
    var id: UUID
    var network: SignatureSocialNetwork
    var url: String

    init(id: UUID = UUID(), network: SignatureSocialNetwork, url: String = "") {
        self.id = id
        self.network = network
        self.url = url
    }
}

struct SignatureGridCell: Identifiable, Codable, Equatable, Sendable {
    var id: UUID
    var imageData: Data?
    var imageWidth: Int
    var title: String
    var subtitle: String
    var detail: String
    var link: String

    init(
        id: UUID = UUID(),
        imageData: Data? = nil,
        imageWidth: Int = 72,
        title: String = "",
        subtitle: String = "",
        detail: String = "",
        link: String = ""
    ) {
        self.id = id
        self.imageData = imageData
        self.imageWidth = imageWidth
        self.title = title
        self.subtitle = subtitle
        self.detail = detail
        self.link = link
    }
}

struct SignatureBlock: Identifiable, Codable, Equatable, Sendable {
    var id: UUID
    var kind: SignatureBlockKind

    var text: String
    var role: SignatureTextRole
    var fontSize: Int
    var colorHex: String
    var bold: Bool
    var italic: Bool
    var underline: Bool
    var align: SignatureAlign
    var link: String

    var imageData: Data?
    var imageWidth: Int
    var imageRadius: Int
    var imageAlt: String
    var imageLink: String

    var contactLayout: SignatureContactLayout
    var contactShowLabels: Bool
    var contactSeparator: String
    var contactFields: [SignatureContactField]

    var columns: Int
    var cells: [SignatureGridCell]
    var gridGap: Int
    var gridVerticalAlign: String

    var dividerColor: String
    var dividerThickness: Int
    var dividerWidthPercent: Int
    var dividerStyle: SignatureDividerStyle

    var spacerHeight: Int

    var socialLinks: [SignatureSocialLink]

    var buttonLabel: String
    var buttonURL: String
    var buttonFill: String
    var buttonTextColor: String
    var buttonRadius: Int

    var html: String

    init(kind: SignatureBlockKind, id: UUID = UUID()) {
        self.id = id
        self.kind = kind
        text = ""
        role = .custom
        fontSize = 13
        colorHex = "#222222"
        bold = false
        italic = false
        underline = false
        align = .left
        link = ""
        imageData = nil
        imageWidth = 120
        imageRadius = 0
        imageAlt = ""
        imageLink = ""
        contactLayout = .stacked
        contactShowLabels = false
        contactSeparator = " · "
        contactFields = [
            SignatureContactField(kind: .email),
            SignatureContactField(kind: .phone),
            SignatureContactField(kind: .website),
            SignatureContactField(kind: .address, enabled: false),
        ]
        columns = 2
        cells = [SignatureGridCell(), SignatureGridCell()]
        gridGap = 16
        gridVerticalAlign = "top"
        dividerColor = "#D0D5DD"
        dividerThickness = 1
        dividerWidthPercent = 100
        dividerStyle = .solid
        spacerHeight = 12
        socialLinks = [
            SignatureSocialLink(network: .linkedin),
            SignatureSocialLink(network: .x),
        ]
        buttonLabel = "Book a time"
        buttonURL = ""
        buttonFill = "#2563EB"
        buttonTextColor = "#FFFFFF"
        buttonRadius = 6
        html = ""
        applyKindDefaults()
    }

    mutating func applyKindDefaults() {
        switch kind {
        case .text:
            fontSize = 14
            bold = false
        case .image:
            imageWidth = 140
        case .contact:
            fontSize = 12
            colorHex = "#4B5563"
        case .grid:
            columns = max(2, min(columns, 4))
            while cells.count < columns { cells.append(SignatureGridCell()) }
            if cells.count > columns { cells = Array(cells.prefix(columns)) }
        case .divider:
            break
        case .spacer:
            spacerHeight = 12
        case .social:
            fontSize = 12
        case .button:
            fontSize = 13
            bold = true
        case .disclaimer:
            fontSize = 11
            colorHex = "#9CA3AF"
            text = "This email is confidential. If you received it in error, please delete it."
        case .html:
            html = "<!-- custom HTML -->"
        }
    }

    mutating func setColumnCount(_ count: Int) {
        columns = max(2, min(count, 4))
        while cells.count < columns { cells.append(SignatureGridCell()) }
        if cells.count > columns { cells = Array(cells.prefix(columns)) }
    }

    var canvasTitle: String {
        switch kind {
        case .text:
            let trimmed = text.trimmingCharacters(in: .whitespacesAndNewlines)
            return trimmed.isEmpty ? role.title : trimmed
        case .image:
            return imageAlt.isEmpty ? (imageData == nil ? "Drop an image" : "Image") : imageAlt
        case .contact:
            return "Contact"
        case .grid:
            return "\(columns)-column grid"
        case .divider:
            return "Divider"
        case .spacer:
            return "Spacer \(spacerHeight)px"
        case .social:
            return "Social"
        case .button:
            return buttonLabel.isEmpty ? "Button" : buttonLabel
        case .disclaimer:
            return "Disclaimer"
        case .html:
            return "Custom HTML"
        }
    }
}

struct MailSignature: Codable, Equatable, Sendable {
    var enabled: Bool
    var onNewMessages: Bool
    var onReplies: Bool
    var mode: SignatureEditorMode
    var htmlSource: String
    var font: SignatureFont
    var fontSize: Int
    var textColor: String
    var accentHex: String
    var blocks: [SignatureBlock]

    static let wrapperID = "z8l-signature"
    static let wrapperClass = "gmail_signature"

    static let `default` = MailSignature(
        enabled: true,
        onNewMessages: true,
        onReplies: true,
        mode: .visual,
        htmlSource: "",
        font: .arial,
        fontSize: 13,
        textColor: "#222222",
        accentHex: "#2563EB",
        blocks: MailSignature.classicBlocks()
    )

    static func classicBlocks(
        name: String = "Your name",
        title: String = "Title",
        company: String = "Company",
        email: String = "you@company.com",
        phone: String = "",
        website: String = "",
        accentHex: String = "#2563EB"
    ) -> [SignatureBlock] {
        var nameBlock = SignatureBlock(kind: .text)
        nameBlock.role = .name
        nameBlock.text = name
        nameBlock.fontSize = 16
        nameBlock.bold = true
        nameBlock.colorHex = "#111827"

        var titleBlock = SignatureBlock(kind: .text)
        titleBlock.role = .title
        titleBlock.text = title.isEmpty && company.isEmpty ? "Title  ·  Company" : [title, company].filter { !$0.isEmpty }.joined(separator: "  ·  ")
        titleBlock.fontSize = 13
        titleBlock.colorHex = "#4B5563"

        var contact = SignatureBlock(kind: .contact)
        contact.contactLayout = .inline
        contact.contactFields = [
            SignatureContactField(kind: .email, value: email, enabled: !email.isEmpty),
            SignatureContactField(kind: .phone, value: phone, enabled: !phone.isEmpty),
            SignatureContactField(kind: .website, value: website, enabled: !website.isEmpty),
            SignatureContactField(kind: .address, enabled: false),
        ]

        var divider = SignatureBlock(kind: .divider)
        divider.dividerWidthPercent = 40
        divider.dividerColor = "#2563EB"
        divider.dividerThickness = 2
        return [nameBlock, titleBlock, contact, divider]
    }

    var isBlank: Bool {
        compiledHTML().trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
    }

    func compiledHTML() -> String {
        switch mode {
        case .html:
            return htmlSource.trimmingCharacters(in: .whitespacesAndNewlines)
        case .visual:
            return SignatureHTML.compile(self)
        }
    }

    func wrappedHTML() -> String {
        let inner = compiledHTML().trimmingCharacters(in: .whitespacesAndNewlines)
        guard !inner.isEmpty else { return "" }
        if inner.localizedCaseInsensitiveContains(Self.wrapperID)
            || inner.localizedCaseInsensitiveContains("class=\"gmail_signature\"")
        {
            return inner
        }
        return """
        <div class="\(Self.wrapperClass)" id="\(Self.wrapperID)" data-smartmail="gmail_signature">
        \(inner)
        </div>
        """
    }

    func shouldInclude(isReply: Bool) -> Bool {
        guard enabled, !isBlank else { return false }
        return isReply ? onReplies : onNewMessages
    }

    func appended(to body: String, isReply: Bool) -> String {
        guard shouldInclude(isReply: isReply) else { return body }
        let signature = wrappedHTML()
        guard !signature.isEmpty else { return body }
        if body.localizedCaseInsensitiveContains(Self.wrapperID) { return body }
        let htmlBody: String
        if MailHTML.looksLikeHTML(body) {
            htmlBody = body
        } else {
            htmlBody = MailComposeHTML.wrapPlain(body)
        }
        return SignatureHTML.insert(signature, into: htmlBody)
    }

    func applying(person: Person) -> MailSignature {
        var copy = self
        for index in copy.blocks.indices {
            switch copy.blocks[index].kind {
            case .text:
                switch copy.blocks[index].role {
                case .name: copy.blocks[index].text = person.name
                case .title: copy.blocks[index].text = person.title
                case .company: copy.blocks[index].text = person.company
                case .email: copy.blocks[index].text = person.email
                case .custom: break
                }
            case .contact:
                for field in copy.blocks[index].contactFields.indices {
                    let kind = copy.blocks[index].contactFields[field].kind
                    let value: String
                    switch kind {
                    case .phone: value = person.phone
                    case .email: value = person.email
                    case .website: value = person.website
                    case .address: value = person.address
                    case .custom: continue
                    }
                    if !value.isEmpty {
                        copy.blocks[index].contactFields[field].value = value
                        copy.blocks[index].contactFields[field].enabled = true
                    }
                }
            case .grid:
                if let first = copy.blocks[index].cells.indices.first {
                    if copy.blocks[index].cells[first].title.isEmpty {
                        copy.blocks[index].cells[first].title = person.name
                    }
                    if copy.blocks[index].cells[first].subtitle.isEmpty {
                        copy.blocks[index].cells[first].subtitle = [person.title, person.company]
                            .filter { !$0.isEmpty }
                            .joined(separator: " · ")
                    }
                    if copy.blocks[index].cells[first].detail.isEmpty {
                        copy.blocks[index].cells[first].detail = person.email
                    }
                }
            default:
                break
            }
        }
        return copy
    }

    mutating func applyTemplate(_ template: SignatureTemplate, person: Person?) {
        mode = .visual
        blocks = template.makeBlocks(person: person, accent: accentHex)
        if let person {
            self = applying(person: person)
        }
    }
}

enum SignatureTemplate: String, CaseIterable, Identifiable, Sendable {
    case classic
    case logoLeft
    case photoCard
    case compact
    case banner
    case minimal
    case team
    case legal

    var id: String { rawValue }

    var title: String {
        switch self {
        case .classic: "Classic stack"
        case .logoLeft: "Logo left"
        case .photoCard: "Photo card"
        case .compact: "Compact line"
        case .banner: "Banner"
        case .minimal: "Name + email"
        case .team: "Team grid"
        case .legal: "Legal"
        }
    }

    func makeBlocks(person: Person?, accent: String) -> [SignatureBlock] {
        let name: String = {
            if let person, !person.name.isEmpty { return person.name }
            return "Your name"
        }()
        let title = person?.title ?? ""
        let company = person?.company ?? ""
        let email = person?.email ?? "you@company.com"
        let phone = person?.phone ?? ""
        let website = person?.website ?? ""

        switch self {
        case .classic:
            return MailSignature.classicBlocks(
                name: name,
                title: title,
                company: company,
                email: email,
                phone: phone,
                website: website,
                accentHex: accent
            )
        case .logoLeft:
            var grid = SignatureBlock(kind: .grid)
            grid.columns = 2
            grid.cells = [
                SignatureGridCell(imageWidth: 88, title: "", subtitle: "", detail: ""),
                SignatureGridCell(
                    title: name,
                    subtitle: [title, company].filter { !$0.isEmpty }.joined(separator: " · "),
                    detail: [email, phone].filter { !$0.isEmpty }.joined(separator: " · ")
                ),
            ]
            var contact = SignatureBlock(kind: .contact)
            contact.contactLayout = .inline
            contact.contactFields = [
                SignatureContactField(kind: .email, value: email),
                SignatureContactField(kind: .website, value: website, enabled: !website.isEmpty),
            ]
            var divider = SignatureBlock(kind: .divider)
            divider.dividerColor = accent
            return [grid, contact, divider]
        case .photoCard:
            var grid = SignatureBlock(kind: .grid)
            grid.columns = 2
            grid.cells = [
                SignatureGridCell(imageWidth: 64, title: name, subtitle: title, detail: company),
                SignatureGridCell(
                    title: email,
                    subtitle: phone,
                    detail: website
                ),
            ]
            var social = SignatureBlock(kind: .social)
            return [grid, social]
        case .compact:
            var line = SignatureBlock(kind: .text)
            line.role = .custom
            line.fontSize = 13
            line.text = [name, title, email].filter { !$0.isEmpty }.joined(separator: "  ·  ")
            return [line]
        case .banner:
            var image = SignatureBlock(kind: .image)
            image.imageWidth = 480
            image.imageAlt = "Banner"
            var nameBlock = SignatureBlock(kind: .text)
            nameBlock.role = .name
            nameBlock.text = name
            nameBlock.bold = true
            nameBlock.fontSize = 16
            var contact = SignatureBlock(kind: .contact)
            contact.contactLayout = .inline
            contact.contactFields = [
                SignatureContactField(kind: .email, value: email),
                SignatureContactField(kind: .phone, value: phone, enabled: !phone.isEmpty),
            ]
            return [image, nameBlock, contact]
        case .minimal:
            var nameBlock = SignatureBlock(kind: .text)
            nameBlock.role = .name
            nameBlock.text = name
            nameBlock.bold = true
            nameBlock.fontSize = 14
            var emailBlock = SignatureBlock(kind: .text)
            emailBlock.role = .email
            emailBlock.text = email
            emailBlock.fontSize = 12
            emailBlock.colorHex = "#4B5563"
            emailBlock.link = "mailto:\(email)"
            return [nameBlock, emailBlock]
        case .team:
            var grid = SignatureBlock(kind: .grid)
            grid.columns = 3
            grid.cells = [
                SignatureGridCell(title: name, subtitle: title, detail: email),
                SignatureGridCell(title: company, subtitle: "Team", detail: website),
                SignatureGridCell(title: "Let’s talk", subtitle: phone, detail: website),
            ]
            return [grid]
        case .legal:
            var blocks = MailSignature.classicBlocks(
                name: name,
                title: title,
                company: company,
                email: email,
                phone: phone,
                website: website,
                accentHex: accent
            )
            var spacer = SignatureBlock(kind: .spacer)
            spacer.spacerHeight = 16
            var disclaimer = SignatureBlock(kind: .disclaimer)
            disclaimer.text = "Confidential. If you are not the intended recipient, please delete this message and notify the sender."
            blocks.append(contentsOf: [spacer, disclaimer])
            return blocks
        }
    }
}

enum SignatureHTML {
    static func compile(_ signature: MailSignature) -> String {
        let rows = signature.blocks.compactMap { compileBlock($0, theme: signature) }.joined()
        guard !rows.isEmpty else { return "" }
        return """
        <table cellpadding="0" cellspacing="0" border="0" style="border-collapse:collapse;font-family:\(escape(signature.font.css));font-size:\(signature.fontSize)px;color:\(escape(signature.textColor));line-height:1.45">
        \(rows)
        </table>
        """
    }

    static func insert(_ signature: String, into html: String) -> String {
        let wrapped = """
        <div><br></div>
        \(signature)
        """
        if let cut = quoteStart(in: html) {
            return String(html[..<cut]) + wrapped + String(html[cut...])
        }
        return html + wrapped
    }

    static func quoteStart(in html: String) -> String.Index? {
        var earliest: String.Index?
        func consider(_ index: String.Index?) {
            guard let index else { return }
            if earliest == nil || index < earliest! { earliest = index }
        }
        for pattern in [
            #"class\s*=\s*["'][^"']*gmail_quote"#,
            #"class\s*=\s*["'][^"']*gmail_attr"#,
            "<blockquote",
        ] {
            consider(html.range(of: pattern, options: [.regularExpression, .caseInsensitive])?.lowerBound)
        }
        return earliest
    }

    private static func compileBlock(_ block: SignatureBlock, theme: MailSignature) -> String? {
        let inner: String
        switch block.kind {
        case .text:
            let value = block.text.trimmingCharacters(in: .whitespacesAndNewlines)
            guard !value.isEmpty else { return nil }
            inner = styledText(block, fallbackColor: theme.textColor)
        case .image:
            guard let data = block.imageData, let uri = dataURI(data) else { return nil }
            var img = "<img src=\"\(uri)\" width=\"\(block.imageWidth)\" alt=\"\(escape(block.imageAlt))\" style=\"display:block;border:0;outline:none;text-decoration:none;width:\(block.imageWidth)px;max-width:100%;height:auto;border-radius:\(block.imageRadius)px\">"
            if !block.imageLink.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty {
                img = "<a href=\"\(escape(block.imageLink))\" target=\"_blank\">\(img)</a>"
            }
            inner = aligned(img, block.align)
        case .contact:
            let fields = block.contactFields.filter { $0.enabled && !$0.value.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty }
            guard !fields.isEmpty else { return nil }
            let pieces = fields.map { field -> String in
                let raw = field.value.trimmingCharacters(in: .whitespacesAndNewlines)
                let linked = linkedContact(field.kind, value: raw)
                if block.contactShowLabels, !field.kind.prefix.isEmpty {
                    return "<span style=\"color:#9CA3AF\">\(field.kind.prefix)</span>&nbsp;\(linked)"
                }
                return linked
            }
            if block.contactLayout == .inline {
                inner = "<div style=\"font-size:\(block.fontSize)px;color:\(escape(block.colorHex))\">\(pieces.joined(separator: escape(block.contactSeparator)))</div>"
            } else {
                inner = pieces.map { "<div style=\"font-size:\(block.fontSize)px;color:\(escape(block.colorHex))\">\($0)</div>" }.joined()
            }
        case .grid:
            inner = compileGrid(block, theme: theme)
            if inner.isEmpty { return nil }
        case .divider:
            let style = "border:0;border-top:\(block.dividerThickness)px \(block.dividerStyle.rawValue) \(escape(block.dividerColor));width:\(block.dividerWidthPercent)%;margin:8px 0"
            inner = "<hr style=\"\(style)\">"
        case .spacer:
            inner = "<div style=\"height:\(block.spacerHeight)px;line-height:\(block.spacerHeight)px;font-size:1px\">&nbsp;</div>"
        case .social:
            let links = block.socialLinks.filter { !$0.url.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty }
            guard !links.isEmpty else { return nil }
            inner = links.map { link in
                "<a href=\"\(escape(link.url))\" style=\"color:\(link.network.hex);text-decoration:none;font-size:\(block.fontSize)px;font-weight:600;margin-right:12px\">\(escape(link.network.title))</a>"
            }.joined()
        case .button:
            let label = block.buttonLabel.trimmingCharacters(in: .whitespacesAndNewlines)
            let url = block.buttonURL.trimmingCharacters(in: .whitespacesAndNewlines)
            guard !label.isEmpty else { return nil }
            let pill = "<span style=\"display:inline-block;background:\(escape(block.buttonFill));color:\(escape(block.buttonTextColor));font-size:\(block.fontSize)px;font-weight:\(block.bold ? "700" : "500");padding:8px 14px;border-radius:\(block.buttonRadius)px\">\(escape(label))</span>"
            inner = url.isEmpty ? pill : "<a href=\"\(escape(url))\" style=\"text-decoration:none\">\(pill)</a>"
        case .disclaimer:
            let value = block.text.trimmingCharacters(in: .whitespacesAndNewlines)
            guard !value.isEmpty else { return nil }
            inner = "<div style=\"font-size:\(block.fontSize)px;color:\(escape(block.colorHex));max-width:520px\">\(escape(value).replacingOccurrences(of: "\n", with: "<br>"))</div>"
        case .html:
            let raw = block.html.trimmingCharacters(in: .whitespacesAndNewlines)
            guard !raw.isEmpty else { return nil }
            inner = raw
        }
        return "<tr><td style=\"padding:0 0 6px 0;text-align:\(block.align.css)\">\(inner)</td></tr>"
    }

    private static func compileGrid(_ block: SignatureBlock, theme: MailSignature) -> String {
        let columns = max(1, min(block.columns, 4))
        let cells = Array(block.cells.prefix(columns))
        guard cells.contains(where: { !$0.title.isEmpty || !$0.subtitle.isEmpty || !$0.detail.isEmpty || $0.imageData != nil }) else {
            return ""
        }
        let width = 100 / max(cells.count, 1)
        let tds = cells.map { cell -> String in
            var parts: [String] = []
            if let data = cell.imageData, let uri = dataURI(data) {
                var img = "<img src=\"\(uri)\" width=\"\(cell.imageWidth)\" alt=\"\" style=\"display:block;border:0;width:\(cell.imageWidth)px;height:auto;border-radius:8px\">"
                if !cell.link.isEmpty {
                    img = "<a href=\"\(escape(cell.link))\">\(img)</a>"
                }
                parts.append(img)
            }
            if !cell.title.isEmpty {
                parts.append("<div style=\"font-weight:700;font-size:14px;color:\(escape(theme.textColor));padding-top:4px\">\(escape(cell.title))</div>")
            }
            if !cell.subtitle.isEmpty {
                parts.append("<div style=\"font-size:12px;color:#4B5563\">\(escape(cell.subtitle))</div>")
            }
            if !cell.detail.isEmpty {
                parts.append("<div style=\"font-size:12px;color:#6B7280\">\(escape(cell.detail))</div>")
            }
            return "<td width=\"\(width)%\" valign=\"\(block.gridVerticalAlign)\" style=\"padding-right:\(block.gridGap)px;vertical-align:\(block.gridVerticalAlign)\">\(parts.joined())</td>"
        }
        return "<table cellpadding=\"0\" cellspacing=\"0\" border=\"0\" style=\"border-collapse:collapse;width:100%\"><tr>\(tds.joined())</tr></table>"
    }

    private static func styledText(_ block: SignatureBlock, fallbackColor: String) -> String {
        var css = "font-size:\(block.fontSize)px;color:\(escape(block.colorHex.isEmpty ? fallbackColor : block.colorHex))"
        if block.bold { css += ";font-weight:700" }
        if block.italic { css += ";font-style:italic" }
        var inner = escape(block.text).replacingOccurrences(of: "\n", with: "<br>")
        if block.underline { inner = "<u>\(inner)</u>" }
        let href = block.link.trimmingCharacters(in: .whitespacesAndNewlines)
        if !href.isEmpty {
            inner = "<a href=\"\(escape(href))\" style=\"\(css);text-decoration:\(block.underline ? "underline" : "none")\">\(inner)</a>"
            return inner
        }
        return "<div style=\"\(css)\">\(inner)</div>"
    }

    private static func linkedContact(_ kind: SignatureContactKind, value: String) -> String {
        switch kind {
        case .email:
            return "<a href=\"mailto:\(escape(value))\" style=\"color:inherit;text-decoration:none\">\(escape(value))</a>"
        case .phone:
            let tel = value.filter { $0.isNumber || $0 == "+" }
            return "<a href=\"tel:\(escape(tel))\" style=\"color:inherit;text-decoration:none\">\(escape(value))</a>"
        case .website:
            var href = value
            if !href.contains("://") { href = "https://\(href)" }
            return "<a href=\"\(escape(href))\" style=\"color:inherit;text-decoration:none\">\(escape(value))</a>"
        case .address, .custom:
            return escape(value)
        }
    }

    private static func aligned(_ inner: String, _ align: SignatureAlign) -> String {
        "<div style=\"text-align:\(align.css)\">\(inner)</div>"
    }

    static func dataURI(_ data: Data) -> String? {
        guard !data.isEmpty else { return nil }
        let mime: String
        if data.starts(with: [0x89, 0x50, 0x4E, 0x47]) {
            mime = "image/png"
        } else if data.starts(with: [0x47, 0x49, 0x46]) {
            mime = "image/gif"
        } else {
            mime = "image/jpeg"
        }
        return "data:\(mime);base64,\(data.base64EncodedString())"
    }

    static func ingestImage(from url: URL) -> Data? {
        let accessed = url.startAccessingSecurityScopedResource()
        defer { if accessed { url.stopAccessingSecurityScopedResource() } }
        guard let image = NSImage(contentsOf: url) else { return nil }
        return ingestImage(image)
    }

    static func ingestImage(_ image: NSImage, maxPixel: CGFloat = 900) -> Data? {
        let size = image.size
        guard size.width > 0, size.height > 0 else { return nil }
        let scale = min(1, maxPixel / max(size.width, size.height))
        let width = max(1, Int((size.width * scale).rounded()))
        let height = max(1, Int((size.height * scale).rounded()))
        guard let bitmap = NSBitmapImageRep(
            bitmapDataPlanes: nil,
            pixelsWide: width,
            pixelsHigh: height,
            bitsPerSample: 8,
            samplesPerPixel: 4,
            hasAlpha: true,
            isPlanar: false,
            colorSpaceName: .deviceRGB,
            bytesPerRow: 0,
            bitsPerPixel: 0
        ) else { return nil }
        bitmap.size = NSSize(width: width, height: height)
        NSGraphicsContext.saveGraphicsState()
        NSGraphicsContext.current = NSGraphicsContext(bitmapImageRep: bitmap)
        NSGraphicsContext.current?.imageInterpolation = .high
        image.draw(
            in: NSRect(x: 0, y: 0, width: width, height: height),
            from: .zero,
            operation: .copy,
            fraction: 1
        )
        NSGraphicsContext.restoreGraphicsState()
        let hasAlpha = bitmapHasVisibleAlpha(bitmap)
        if hasAlpha {
            return bitmap.representation(using: .png, properties: [:])
        }
        return bitmap.representation(using: .jpeg, properties: [.compressionFactor: 0.86])
    }

    private static func bitmapHasVisibleAlpha(_ bitmap: NSBitmapImageRep) -> Bool {
        guard bitmap.hasAlpha, let data = bitmap.bitmapData else { return false }
        let bpp = max(bitmap.bitsPerPixel / 8, 4)
        let count = bitmap.pixelsWide * bitmap.pixelsHigh
        var i = 0
        while i < count {
            if data[i * bpp + 3] < 250 { return true }
            i += 1
        }
        return false
    }

    @MainActor
    static func ingestImageProviders(_ providers: [NSItemProvider]) async -> Data? {
        for provider in providers {
            if provider.hasItemConformingToTypeIdentifier(UTType.image.identifier) {
                nonisolated(unsafe) let item = provider
                if let url = try? await loadURL(item) {
                    if let data = ingestImage(from: url) { return data }
                }
                if let data = try? await loadData(item), let image = NSImage(data: data) {
                    return ingestImage(image)
                }
            }
        }
        return nil
    }

    private static func loadURL(_ provider: NSItemProvider) async throws -> URL? {
        try await withCheckedThrowingContinuation { continuation in
            provider.loadItem(forTypeIdentifier: UTType.fileURL.identifier, options: nil) { item, error in
                if let error {
                    continuation.resume(throwing: error)
                    return
                }
                if let url = item as? URL {
                    continuation.resume(returning: url)
                    return
                }
                if let data = item as? Data, let url = URL(dataRepresentation: data, relativeTo: nil) {
                    continuation.resume(returning: url)
                    return
                }
                continuation.resume(returning: nil)
            }
        }
    }

    private static func loadData(_ provider: NSItemProvider) async throws -> Data? {
        try await withCheckedThrowingContinuation { continuation in
            provider.loadDataRepresentation(forTypeIdentifier: UTType.image.identifier) { data, error in
                if let error {
                    continuation.resume(throwing: error)
                    return
                }
                continuation.resume(returning: data)
            }
        }
    }

    private static func escape(_ value: String) -> String {
        MailComposeHTML.escape(value)
    }
}
