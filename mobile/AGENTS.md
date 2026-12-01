# Expo HAS CHANGED

Read the exact versioned docs at https://docs.expo.dev/versions/v57.0.0/ before writing any code.

# Build screens from src/ui/

A button, a text box, a label, a sheet, a list row: the app has one of each in
`src/ui/`, and the table is in the root AGENTS.md ("Shared primitives", "In
the app"). Use it rather than a `Pressable` with its own `StyleSheet`.
`node scripts/check-primitives.cjs` fails when a raw `<TextInput>` or a
hand-filled `t.primary` button is added outside `src/ui/`.
