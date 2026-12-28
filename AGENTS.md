# KNF

Voice and Drum share a C++ engine, a patch format and an editor.

- `src/knf/` owns synthesis, patches and playback. `src/document/` reads saved sounds.
- `src/editor/` owns interaction and controls. Keep platform details in `src/host/`.
- `library/` holds factory sounds. [CMake](doc/build.md) builds the instruments and packages the editor under `build/`.

Keep each change focused. Use snake_case, two spaces, braces and clang-format in C++. Test the behavior you change.

The repository is public-facing, so keep private sessions, renders and work in progress elsewhere.
