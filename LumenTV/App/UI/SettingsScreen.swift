import SwiftUI

struct SettingsScreen: View {
    @Environment(AppModel.self) private var model
    @State private var editing: Source?
    @State private var adding = false
    @State private var managing: Section?
    @State private var removing: Source?
    @State private var hideNonEnglish = Store.hideNonEnglish
    @State private var liveFormat = Store.liveFormat
    @State private var userAgent = Store.userAgent

    var body: some View {
        NavigationStack {
            Form {
                if model.sources.isEmpty {
                    VStack(alignment: .leading, spacing: 8) {
                        Text("Welcome to Lumen TV").font(.title2.bold())
                        Text("Lumen TV is a player for the IPTV service you already have. Add it with an Xtream Codes login (server, username and password) or an M3U playlist link.")
                            .font(.subheadline)
                            .foregroundStyle(Theme.soft)
                    }
                    .listRowBackground(Color.clear)
                }

                SwiftUI.Section("Your services") {
                    ForEach(model.sources) { service($0) }
                    Button("Add a service", systemImage: "plus") { adding = true }
                }
                .listRowBackground(Theme.panel)

                if model.source != nil {
                    SwiftUI.Section {
                        Toggle("Hide non-English categories", isOn: $hideNonEnglish)
                            .tint(Theme.accent2)
                            .onChange(of: hideNonEnglish) { _, on in model.setHideNonEnglish(on) }
                        ForEach(Section.allCases) { sec in
                            Button { managing = sec } label: {
                                HStack {
                                    Text("\(sec.label) categories").foregroundStyle(Theme.text)
                                    Spacer()
                                    let n = model.hidden[sec]?.count ?? 0
                                    if n > 0 { Text("\(n) hidden").foregroundStyle(Theme.muted) }
                                }
                            }
                        }
                    } header: { Text("Categories") } footer: { Text("You can still show any hidden category from these lists.") }
                    .listRowBackground(Theme.panel)
                }

                SwiftUI.Section {
                    Picker("Live stream format", selection: $liveFormat) {
                        Text("MPEG-TS").tag("ts")
                        Text("HLS").tag("m3u8")
                    }
                    .onChange(of: liveFormat) { _, v in Store.liveFormat = v }
                    TextField("User-Agent (optional)", text: $userAgent)
                        .autocorrectionDisabled()
                        .textInputAutocapitalization(.never)
                        .onChange(of: userAgent) { _, v in Store.userAgent = v.trimmingCharacters(in: .whitespacesAndNewlines) }
                } header: { Text("Playback") } footer: { Text("Lumen TV tries the other format by itself when one doesn't play. Change the User-Agent only if your provider asks for it.") }
                .listRowBackground(Theme.panel)

                SwiftUI.Section("Lumen TV") {
                    Text(unlockText)
                    if model.unlock.status != .unlocked {
                        Button(model.unlock.status == .notStarted ? "Start free trial or unlock" : "Unlock forever") { model.paywall = true }
                    }
                }
                .listRowBackground(Theme.panel)

                SwiftUI.Section("About") {
                    Text("Lumen TV is a media player. It does not provide, sell or include any TV channels, movies or shows. You need your own subscription from an IPTV provider, and you are responsible for having the rights to the content you play.")
                    Text("Your service details are stored only on this iPhone. Playback uses VLCKit by VideoLAN, licensed under LGPL 2.1.")
                }
                .font(.footnote)
                .foregroundStyle(Theme.muted)
                .listRowBackground(Theme.panel)
            }
            .scrollContentBackground(.hidden)
            .background(Theme.bg)
            .navigationTitle("Settings")
        }
        .task(id: model.source) { await model.loadAccount() }
        .sheet(isPresented: $adding) { SourceForm(existing: nil) }
        .sheet(item: $editing) { SourceForm(existing: $0) }
        .sheet(item: $managing) { CategoryManager(section: $0) }
        .confirmationDialog("Remove \(removing?.name ?? "")?", isPresented: Binding(get: { removing != nil }, set: { if !$0 { removing = nil } }), titleVisibility: .visible, presenting: removing) { s in
            Button("Remove", role: .destructive) { model.remove(s) }
        } message: { _ in Text("Its favorites, hidden categories and watch progress on this iPhone are removed too.") }
    }

    private var unlockText: String {
        switch model.unlock.status {
        case .checking: "Checking your purchase…"
        case .notStarted: "Your 7-day free trial hasn't started"
        case .trial(let days): "Free trial: \(days) \(days == 1 ? "day" : "days") left"
        case .expired: "Your free trial has ended"
        case .unlocked: model.unlock.open ? "Test build: no trial or payment needed" : "Unlocked. Thank you for your purchase!"
        }
    }

    private func service(_ s: Source) -> some View {
        let active = s.id == model.source?.id
        return VStack(alignment: .leading, spacing: 8) {
            HStack {
                Text(s.name).font(.headline)
                Spacer()
                if active { Text("In use").font(.caption2.bold()).padding(.horizontal, 8).padding(.vertical, 2).background(Theme.accent2, in: Capsule()) }
            }
            Text(s.type == .xtream ? "Xtream · \(s.server) · \(s.username)" : "M3U · \(s.url)").lineLimit(1)
            if active, let a = model.account {
                Text("\(a.status) · Expires \(a.expires?.formatted(date: .abbreviated, time: .omitted) ?? "never") · Connections \(a.activeCons)/\(a.maxCons)")
            }
            HStack(spacing: 8) {
                if active { Button("Refresh") { model.refreshEverything() }.buttonStyle(Pill()) } else {
                    Button("Use") { model.activate(s.id) }.buttonStyle(Pill(primary: true))
                }
                Button("Edit") { editing = s }.buttonStyle(Pill())
                Button("Remove") { removing = s }.buttonStyle(Pill())
            }
            .padding(.top, 2)
        }
        .font(.caption)
        .foregroundStyle(Theme.soft)
        .padding(.vertical, 4)
    }
}

// MARK: - Add or edit a service
struct SourceForm: View {
    @Environment(AppModel.self) private var model
    @Environment(\.dismiss) private var dismiss
    let existing: Source?
    @State private var type: SourceType
    @State private var name: String
    @State private var server: String
    @State private var username: String
    @State private var password: String
    @State private var url: String
    @State private var epgUrl: String
    @State private var busy = false
    @State private var error: String?

    init(existing: Source?) {
        self.existing = existing
        _type = State(initialValue: existing?.type ?? .xtream)
        _name = State(initialValue: existing?.name ?? "")
        _server = State(initialValue: existing?.server ?? "")
        _username = State(initialValue: existing?.username ?? "")
        _password = State(initialValue: existing?.password ?? "")
        _url = State(initialValue: existing?.url ?? "")
        _epgUrl = State(initialValue: existing?.epgUrl ?? "")
    }

    var body: some View {
        NavigationStack {
            Form {
                SwiftUI.Section {
                    Picker("Type", selection: $type) {
                        Text("Xtream Codes login").tag(SourceType.xtream)
                        Text("M3U link").tag(SourceType.m3u)
                    }
                    .pickerStyle(.segmented)
                    if type == .xtream {
                        field("Server URL", $server, .URL)
                        field("Username", $username)
                        SecureField("Password", text: $password).textContentType(.oneTimeCode)
                    } else {
                        field("M3U playlist URL", $url, .URL)
                    }
                }
                .listRowBackground(Theme.panel)
                SwiftUI.Section("Optional") {
                    field("Name", $name)
                    field("TV guide (XMLTV) URL", $epgUrl, .URL)
                }
                .listRowBackground(Theme.panel)
                if let error { Text(error).foregroundStyle(Theme.red).listRowBackground(Color.clear) }
            }
            .scrollContentBackground(.hidden)
            .background(Theme.bg)
            .disabled(busy)
            .navigationTitle(existing == nil ? "Add a service" : "Edit service")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) { Button("Cancel") { dismiss() } }
                ToolbarItem(placement: .confirmationAction) {
                    if busy { ProgressView() } else { Button(existing == nil ? "Connect" : "Save", action: submit) }
                }
            }
        }
        .interactiveDismissDisabled(busy)
    }

    private func field(_ label: String, _ text: Binding<String>, _ keyboard: UIKeyboardType = .default) -> some View {
        TextField(label, text: text).keyboardType(keyboard).autocorrectionDisabled().textInputAutocapitalization(.never)
    }

    private func submit() {
        error = nil
        do {
            let s = try Source.make(id: existing?.id ?? UUID().uuidString, type: type, name: name, server: server, username: username,
                                    password: password, url: url, epgUrl: epgUrl)
            busy = true
            Task {
                defer { busy = false }
                do {
                    let message = try await Repo.validate(s)
                    try model.save(s)
                    model.toast = "\(s.name) is ready. \(message)"
                    dismiss()
                } catch { self.error = error.localizedDescription }
            }
        } catch { self.error = error.localizedDescription }
    }
}

extension Source {
    /// Checks and tidies what was typed. A pasted "get.php?username=…&password=…" link becomes an Xtream login.
    static func make(id: String, type: SourceType, name: String, server: String, username: String, password: String,
                     url: String, epgUrl: String) throws -> Source {
        func clean(_ s: String) -> String { s.trimmingCharacters(in: .whitespacesAndNewlines) }
        func web(_ s: String) -> String { s.contains("://") ? s : "http://" + s }
        func origin(_ c: URLComponents) -> String? {
            guard let scheme = c.scheme, let host = c.host, !host.isEmpty else { return nil }
            return "\(scheme)://\(host)" + (c.port.map { ":\($0)" } ?? "")
        }
        var s = Source(id: id, type: type, name: clean(name), epgUrl: clean(epgUrl))
        let address = clean(type == .m3u ? url : server)
        let parts = URLComponents(string: web(address))
        let query = Dictionary((parts?.queryItems ?? []).map { ($0.name, $0.value ?? "") }) { a, _ in a }
        if let user = query["username"], let pass = query["password"], !user.isEmpty, !pass.isEmpty, let base = parts.flatMap(origin) {
            s.type = .xtream
            (s.server, s.username, s.password) = (base, user, pass)
        } else if type == .xtream {
            guard !address.isEmpty, !clean(username).isEmpty, !password.isEmpty else { throw LumenError("Please fill in the server, username and password.") }
            guard let base = parts.flatMap(origin) else { throw LumenError("That server address isn't valid.") }
            (s.server, s.username, s.password) = (base, clean(username), password)
        } else {
            guard !address.isEmpty else { throw LumenError("Please enter the M3U link.") }
            s.url = web(address)
        }
        if s.name.isEmpty { s.name = s.type == .xtream ? parts?.host ?? "My IPTV" : "My playlist" }
        return s
    }
}

// MARK: - Hide or show categories
struct CategoryManager: View {
    @Environment(AppModel.self) private var model
    @Environment(\.dismiss) private var dismiss
    let section: Section
    @State private var hidden: Set<String> = []
    @State private var query = ""

    var body: some View {
        let all = model.categories(section)
        let visible = all.filter { query.isEmpty || $0.category.name.localizedCaseInsensitiveContains(query) }
        NavigationStack {
            Group {
                if all.isEmpty { Notice("Open \(section.label) first so its categories are loaded.") } else {
                    List {
                        SwiftUI.Section {
                            ForEach(visible, id: \.category.id) { c, count in
                                let on = !hidden.contains(c.id)
                                Button { if on { hidden.insert(c.id) } else { hidden.remove(c.id) } } label: {
                                    HStack(spacing: 12) {
                                        Image(systemName: on ? "checkmark.circle.fill" : "circle").foregroundStyle(on ? Theme.accent : Theme.muted)
                                        Text(c.name).strikethrough(!on).foregroundStyle(on ? Theme.text : Theme.muted)
                                        Spacer()
                                        Text("\(count)").font(.caption).foregroundStyle(Theme.muted)
                                    }
                                }
                                .accessibilityValue(on ? "Shown" : "Hidden")
                            }
                        } header: {
                            Text("\(all.filter { !hidden.contains($0.category.id) }.count) of \(all.count) shown")
                        } footer: { Text("Hidden categories disappear from lists, \u{201C}All\u{201D} and search.") }
                        .listRowBackground(Theme.panel)
                    }
                    .scrollContentBackground(.hidden)
                    .searchable(text: $query, placement: .navigationBarDrawer(displayMode: .always), prompt: "Filter categories")
                    .toolbar {
                        ToolbarItem(placement: .confirmationAction) {
                            Button("Save") {
                                model.setHidden(section, hidden)
                                dismiss()
                            }
                        }
                        ToolbarItem(placement: .bottomBar) {
                            HStack {
                                Button("Show all") { hidden.subtract(visible.map(\.category.id)) }
                                Spacer()
                                Button("Hide all") { hidden.formUnion(visible.map(\.category.id)) }
                                Spacer()
                                Button("Hide non-English") { hidden.formUnion(all.map(\.category).filter { Categories.isNonEnglish($0.name) }.map(\.id)) }
                            }
                            .font(.footnote)
                        }
                    }
                }
            }
            .background(Theme.bg.ignoresSafeArea())
            .navigationTitle("\(section.label) categories")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar { ToolbarItem(placement: .cancellationAction) { Button("Cancel") { dismiss() } } }
        }
        .onAppear { hidden = model.hidden[section] ?? [] }
    }
}
