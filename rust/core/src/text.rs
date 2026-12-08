/// ECMAScript string trimming includes the BOM and excludes the Unicode NEL.
pub fn ecmascript_trim(input: &str) -> &str {
    input.trim_matches(|character: char| {
        character == '\u{feff}' || (character.is_whitespace() && character != '\u{0085}')
    })
}
