"""The TypeScript build `leaf-dev` runs on another checkout, such as
`preview --runtime`'s, needs only this checkout's dependencies."""

from leaf_dev import compile_typescript, typescript_modules


def test_another_checkout_compiles_without_its_own_node_modules(tmp_path):
    (tmp_path / "build").mkdir()
    (tmp_path / "build" / "typescript.mjs").touch()
    (tmp_path / "packages").mkdir()
    (tmp_path / "browser").mkdir()
    source = tmp_path / "browser" / "module.ts"
    source.write_text("export const answer: number = 42;\n")

    assert typescript_modules(tmp_path) == [source]
    compile_typescript(tmp_path)

    assert "export const answer" in source.with_suffix(".js").read_text()
