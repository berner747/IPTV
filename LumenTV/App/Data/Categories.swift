import Foundation

enum Section: String, CaseIterable, Identifiable, Hashable {
    case live, movies, series
    var id: String { rawValue }
    var label: String {
        switch self {
        case .live: "Live TV"
        case .movies: "Movies"
        case .series: "TV Shows"
        }
    }
}

/// Hidden categories and the automatic non-English rule (same rules as the Windows and Android apps).
enum Categories {
    private static let enCodes: Set<String> = ["UK", "US", "USA", "GB", "EN", "ENG", "CA", "CAN", "AU", "AUS", "NZ", "IE", "IRL"]
    private static let nonEnCodes = Set((
        "FR FRA DE GER DEU ES ESP SPA IT ITA PT POR BR BRA NL NED BE PL POL RO ROM TR TUR AR ARA ARB GR GRE RU RUS UA UKR " +
        "AL ALB YU EXYU HR CRO RS SRB BA BIH SI SLO MK MKD BG BUL CZ CZE SK SVK HU HUN SE SWE NO NOR DK DEN FI FIN IS " +
        "IR IRN AF AFG PK PAK IN IND HIN BD BAN CN CHN JP JPN KR KOR TH THA VN VIE PH PHI ID INA MY MAL IL ISR KU KUR " +
        "LAT LATAM MX MEX CL CO PE VE EG MA DZ TN SA KSA AE UAE QA KW LB SY IQ JO AM ARM AZ GE KZ UZ SO ET MT CY LT LV " +
        "EE BY MD ME XK CH AT SW TAM TEL MLY PUN URD BEN MAR GUJ KAN CAT QC SCA BEE TJ").split(separator: " ").map(String.init))
    private static let nonEnWords = Pattern("(?<![\\p{L}])(" + [
        "arab", "french", "fran[cç]ais", "france", "german", "deutsch", "spanish", "espa[nñ]ol", "spain", "latin", "latino", "mexic",
        "italia", "italian", "portug", "brasil", "brazil", "dutch", "nederland", "holland", "vlaams", "belgi", "polish", "polska",
        "romania", "turk", "türk", "greek", "greece", "hellas", "russia", "ukrain", "albania", "shqip", "ex-?yu", "balkan", "serbia",
        "croat", "hrvat", "bosn", "maced", "sloven", "slovak", "czech", "hungar", "magyar", "bulgar", "swed", "sverige", "norw", "norsk",
        "danish", "danmark", "denmark", "finland", "finnish", "suomi", "iceland", "swiss", "schweiz", "austria", "österreich", "india(?!na)",
        "hindi", "punjabi", "urdu", "bangla", "bengali", "tamil", "telugu", "malayalam", "kannada", "marathi", "gujarati", "pakistan",
        "persian", "farsi", "iran", "afghan", "kurd", "hebrew", "israel", "chinese", "mandarin", "cantonese", "taiwan", "hong ?kong",
        "japan", "korea", "thai", "vietnam", "filipino", "pinoy", "tagalog", "indonesia", "malaysia", "armenia", "azerbai", "kazakh",
        "uzbek", "somali", "ethiopia", "amharic", "lithuan", "latvia", "eston", "belarus", "moldov", "montenegr", "kosov", "maghreb",
        "morocc", "maroc", "algeri", "tunis", "egypt", "saudi", "emirat", "qatar", "kuwait", "leban", "syria", "iraq", "yemen",
        "sri ?lanka", "nepal", "cambod", "myanmar", "mongol", "quebec", "qu[ée]bec", "catal",
        "nordic", "netherland", "luxembourg", "kazach", "tajik", "surinam", "haiti", "ethop", "canal\\+", "telegu", "sinhala",
        "bhojpuri", "odisha", "odia", "bollywood", "bangal", "yupp", "telemundo", "univision", "unimas", "deportes", "vix\\+",
    ].joined(separator: "|") + ")", ignoreCase: true)
    private static let nonLatin = Pattern("[\\u0370-\\u03FF\\u0400-\\u04FF\\u0530-\\u058F\\u0590-\\u05FF\\u0600-\\u06FF\\u0700-\\u08FF\\u0900-\\u0DFF\\u0E00-\\u0EFF\\u10A0-\\u10FF\\u3040-\\u30FF\\u3400-\\u9FFF\\uAC00-\\uD7AF]")
    private static let prefix = Pattern("^[\\s|\\[({★☆#*•●▶»-]*(EX-?YU|[A-Z]{2,5})\\s*[\\])}|:\\-–•●▶»]")
    private static let suffix = Pattern("[\\[(]([A-Z]{2,5})[\\])]\\s*$")
    private static let subbed = Pattern("(?<![\\p{L}])(eng(lish)?[\\s.-]*sub|sub(s|titled|titles)?)(?![\\p{L}])", ignoreCase: true)

    static func isNonEnglish(_ name: String) -> Bool {
        let s = name.trimmingCharacters(in: .whitespacesAndNewlines)
        if nonLatin.matches(s) { return true }
        let codes = [prefix.groups(s)?[1], suffix.groups(s)?[1]].compactMap { $0 }
        if codes.contains(where: { nonEnCodes.contains($0.replacingOccurrences(of: "-", with: "")) }) { return true }
        if codes.contains(where: enCodes.contains), subbed.matches(s) { return false }
        return nonEnWords.matches(s)
    }

    static func hidden(_ src: String, _ sec: Section) -> Set<String> { Store.set(src, "hidden:\(sec.rawValue)") }
    static func setHidden(_ src: String, _ sec: Section, _ ids: Set<String>) { Store.putSet(src, "hidden:\(sec.rawValue)", ids) }

    /// Hides newly seen non-English categories once; afterwards the user's own choice wins.
    /// With the setting off, restores the ones it hid. Returns how many it just hid.
    static func applyAutoHide(_ src: String, _ sec: Section, _ cats: [Category]) -> Int {
        let seenKey = "auto-seen:\(sec.rawValue)", autoKey = "auto-hid:\(sec.rawValue)"
        var hidden = hidden(src, sec)
        var auto = Store.set(src, autoKey)
        var seen = Store.set(src, seenKey)
        guard Store.hideNonEnglish else {
            if !auto.isEmpty || !seen.isEmpty {
                setHidden(src, sec, hidden.subtracting(auto))
                Store.putSet(src, seenKey, [])
                Store.putSet(src, autoKey, [])
            }
            return 0
        }
        var count = 0
        for c in cats where seen.insert(c.id).inserted && isNonEnglish(c.name) && hidden.insert(c.id).inserted {
            auto.insert(c.id)
            count += 1
        }
        Store.putSet(src, seenKey, seen)
        Store.putSet(src, autoKey, auto)
        if count > 0 { setHidden(src, sec, hidden) }
        return count
    }

    /// Used when the setting is switched on again: re-check every category.
    static func resetAuto(_ src: String) {
        for sec in Section.allCases { Store.putSet(src, "auto-seen:\(sec.rawValue)", []) }
    }
}
