"""左移 UI 静态门禁单测：在本地 pre-commit 与 GitHub Actions CI 中零依赖自动拦截常见前端回归。"""
from __future__ import annotations

import re
import unittest
from pathlib import Path

REPO_ROOT = Path(__file__).resolve().parent.parent
SRC_DIR = REPO_ROOT / "frontend" / "src"
APP_HTML = REPO_ROOT / "scripts" / "app.html"


def _strip_css_comments(css: str) -> str:
    return re.sub(r"/\*[\s\S]*?\*/", "", css)


def _check_css_text(css: str, *, check_color_scheme: bool = True) -> list[str]:
    clean = _strip_css_comments(css)
    errs: list[str] = []
    if re.search(r"transition\s*:\s*all\b", clean):
        errs.append("FragileTransition: forbidden `transition: all`")
    for m in re.finditer(r"grid-template-columns\s*:\s*repeat\(\s*([5-9]|\d{2,})\s*,\s*minmax\(\s*0\b", clean):
        errs.append(f"FragileFixedGrid: fixed repeat({m.group(1)}, minmax(0, ...)) overflows in narrow sidebars")
    if check_color_scheme and '[data-theme="dark"]' in clean:
        if not (re.search(r"color-scheme\s*:\s*light\b", clean) and re.search(r"color-scheme\s*:\s*dark\b", clean)):
            errs.append("MissingColorScheme: explicit light/dark color-scheme required")
    return errs


class UiGateTest(unittest.TestCase):
    def test_negative_examples_are_blocked(self) -> None:
        bad_css = """
        .broken-row { grid-template-columns: repeat(5, minmax(0, 1fr)); }
        .broken-btn { transition: all 200ms ease; }
        """
        errs = _check_css_text(bad_css)
        self.assertTrue(any("FragileFixedGrid" in e for e in errs))
        self.assertTrue(any("FragileTransition" in e for e in errs))

    def test_frontend_css_passes_static_gate(self) -> None:
        combined: list[str] = []
        for css_path in sorted(SRC_DIR.rglob("*.css")):
            txt = css_path.read_text(encoding="utf-8", errors="ignore")
            combined.append(txt)
            errs = _check_css_text(txt, check_color_scheme=False)
            self.assertEqual(errs, [], f"{css_path.name}: {errs}")
        all_errs = _check_css_text("\n".join(combined), check_color_scheme=True)
        self.assertEqual(all_errs, [], f"combined CSS: {all_errs}")

    def test_prebuilt_mcp_app_html_csp_and_size(self) -> None:
        self.assertTrue(APP_HTML.exists(), "scripts/app.html must exist")
        size = APP_HTML.stat().st_size
        self.assertGreater(size, 0)
        self.assertLessEqual(size, 10 * 1024 * 1024)
        html = APP_HTML.read_text(encoding="utf-8", errors="ignore")
        self.assertIsNone(re.search(r'<script[^>]+src=["\']https?://', html, re.IGNORECASE))
        self.assertIsNone(re.search(r'<link[^>]+href=["\']https?://', html, re.IGNORECASE))


if __name__ == "__main__":
    unittest.main()
