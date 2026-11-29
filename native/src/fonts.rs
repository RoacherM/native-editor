const FALLBACK_FONTS: [&str; 4] = ["SF Mono", "Menlo", "Monaco", "Courier New"];
const PRIORITY_FONTS: [&str; 10] = [
    "SF Mono",
    "Menlo",
    "Monaco",
    "JetBrainsMono Nerd Font Mono",
    "JetBrains Mono",
    "Fira Code",
    "Cascadia Code",
    "Source Code Pro",
    "IBM Plex Mono",
    "Courier New",
];

fn normalize_font_families(fonts: impl IntoIterator<Item = String>) -> Vec<String> {
    let mut seen = std::collections::HashSet::new();
    let mut names = fonts
        .into_iter()
        .filter(|name| !name.starts_with('.') && !name.is_empty())
        .filter(|name| seen.insert(name.to_lowercase()))
        .collect::<Vec<_>>();
    names.sort_by_cached_key(|name| name.to_lowercase());

    let mut prioritized = Vec::new();
    for priority in PRIORITY_FONTS {
        if let Some(index) = names
            .iter()
            .position(|name| name.eq_ignore_ascii_case(priority))
        {
            prioritized.push(names.remove(index));
        }
    }
    prioritized.extend(names);
    prioritized
}

fn fallback_font_families() -> Vec<String> {
    FALLBACK_FONTS.iter().map(|name| (*name).to_owned()).collect()
}

#[cfg(target_os = "macos")]
pub fn list_installed_fonts() -> Vec<String> {
    use std::ptr::NonNull;

    use objc2_core_foundation::{CFRetained, CFString};
    use objc2_core_text::CTFontManagerCopyAvailableFontFamilyNames;

    // SAFETY: CoreText documents this enumeration as safe to call on any thread.
    let families = unsafe { CTFontManagerCopyAvailableFontFamilyNames() };
    let names = (0..families.count()).filter_map(|index| {
        // SAFETY: CoreText returns a CFArray of CFString names and the index is in range.
        let item = unsafe { families.value_at_index(index) };
        let item = NonNull::new(item.cast_mut().cast::<CFString>())?;
        // SAFETY: CFArray retains its elements for the lifetime of `families`.
        let item = unsafe { CFRetained::retain(item) };
        Some(item.to_string())
    });
    let normalized = normalize_font_families(names);
    if normalized.is_empty() {
        fallback_font_families()
    } else {
        normalized
    }
}

#[cfg(not(target_os = "macos"))]
pub fn list_installed_fonts() -> Vec<String> {
    fallback_font_families()
}

#[cfg(test)]
mod tests {
    use std::collections::HashSet;

    use super::{fallback_font_families, list_installed_fonts, normalize_font_families};

    #[test]
    fn installed_font_query_returns_visible_unique_family_names() {
        let names = list_installed_fonts();
        let unique = names
            .iter()
            .map(|name| name.to_lowercase())
            .collect::<HashSet<_>>();

        assert!(!names.is_empty());
        assert!(names.iter().all(|name| !name.starts_with('.')));
        assert_eq!(unique.len(), names.len());
    }

    #[test]
    fn filters_internal_names_deduplicates_sorts_and_prioritizes_programming_fonts() {
        let names = normalize_font_families([
            "zeta".to_owned(),
            ".AppleSystemUIFont".to_owned(),
            "menlo".to_owned(),
            "Alpha".to_owned(),
            "Menlo".to_owned(),
            "Fira Code".to_owned(),
        ]);

        assert_eq!(names, ["menlo", "Fira Code", "Alpha", "zeta"]);
    }

    #[test]
    fn fallback_contains_common_monospace_families_in_preference_order() {
        assert_eq!(
            fallback_font_families(),
            ["SF Mono", "Menlo", "Monaco", "Courier New"]
        );
    }
}
