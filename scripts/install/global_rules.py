"""Shared global-guidance builder and atomic fenced-block writer for every host.

`ALWAYS_ON` is the single source of truth:
- Copilot, Codex, and opencode inline each skill's Markdown body (`claude_imports=False`).
- Claude Code emits live `@<repo_root>/skills/<name>/SKILL.md` imports (`claude_imports=True`).
- Every host writes one `<!-- private-ai-harness:start --> ... <!-- private-ai-harness:end -->`
  block via `sync_fenced_block()`, preserving all user content outside the fence.
"""

from __future__ import annotations

from pathlib import Path
import re
import sys
import tempfile

ALWAYS_ON = (
    (
        "partner-stance",
        "Candid & warm partner stance",
    ),
    (
        "first-principles",
        "First principles & Feynman understanding",
    ),
    (
        "divide-and-conquer",
        "Divide & conquer — core idea, smallest parts, edge cases, full draft, then apply",
    ),
    ("research-hygiene", "Research hygiene (no search smuggling)"),
)

FENCE_START = "<!-- private-ai-harness:start -->"
FENCE_END = "<!-- private-ai-harness:end -->"

_CLAUDE_LEGACY_PATTERNS = (
    re.compile(
        r"\n*<!-- CODEGRAPH_START -->.*?<!-- CODEGRAPH_END -->[^\n]*(?:\n|$)",
        re.DOTALL,
    ),
    re.compile(
        r"\n*^## (?:Caveman Mode|Commit Discipline|Development Workflow|Engineering Catalogue|"
        r"Karpathy Guidelines|Partner Stance|First-Principles Reasoning|Divide & Conquer|"
        r"Research Hygiene)\n(?:(?!^## |^<!-- )(?:[^\n]+\n|[^\n]+$|\n))*",
        re.MULTILINE,
    ),
)


def skill_body(repo_root: str | Path, name: str) -> str:
    text = (Path(repo_root) / "skills" / name / "SKILL.md").read_text(encoding="utf-8")
    if text.startswith("---"):
        text = text.split("---", 2)[2]
    return text.strip()


def always_on_rules(
    repo_root: str | Path, *, claude_imports: bool = False, entries=ALWAYS_ON
) -> str:
    root = Path(repo_root)
    if claude_imports:
        return "\n\n".join(
            f"### {title}\n\n@{root / 'skills' / name / 'SKILL.md'}"
            for name, title in entries
        )
    return "\n\n".join(
        f"### {title}\n\n{skill_body(root, name)}" for name, title in entries
    )


def sync_fenced_block(
    target_path: str | Path, inner_body: str, *, legacy_patterns=()
) -> None:
    path = Path(target_path)
    current = path.read_text(encoding="utf-8") if path.exists() else ""
    cleaned = current
    for pattern in legacy_patterns:
        cleaned, _ = pattern.subn("\n", cleaned)

    block = f"{FENCE_START}\n{inner_body.strip()}\n{FENCE_END}"
    if FENCE_START in cleaned and FENCE_END in cleaned:
        before, remainder = cleaned.split(FENCE_START, 1)
        _, after = remainder.split(FENCE_END, 1)
        prefix = before.rstrip()
        suffix = after.lstrip("\n")
        updated = (
            (prefix + "\n\n" if prefix else "")
            + block
            + ("\n\n" + suffix.lstrip() if suffix.strip() else "\n")
        )
    else:
        prefix = cleaned.rstrip()
        updated = (prefix + "\n\n" if prefix else "") + block + "\n"

    path.parent.mkdir(parents=True, exist_ok=True)
    tmp = path.with_suffix(path.suffix + ".tmp")
    tmp.write_text(updated, encoding="utf-8")
    tmp.replace(path)


def claude_guidance_body(repo_root: str | Path, entries=ALWAYS_ON) -> str:
    root = Path(repo_root)
    return f"""## Private AI Harness

- Browse or pick tools with `/engineer`. Every skill and subagent is indexed in
  `{root / 'skills/engineer/catalogue.md'}`; read it when choosing a tool. Nothing chains on its own.
- Persistent output style default (`ultra`) lives in `~/.claude/output-styles/caveman.md`;
  the skill below is for mid-session level switching (`/caveman lite|full|ultra`, `"normal mode"`).

@{root / 'skills/caveman/SKILL.md'}

### Commit discipline

@{root / 'skills/commit-discipline/SKILL.md'}

{always_on_rules(root, claude_imports=True, entries=entries)}"""


def sync_claude_guidance(
    claude_md_path: str | Path, repo_root: str | Path, entries=ALWAYS_ON
) -> None:
    sync_fenced_block(
        claude_md_path,
        claude_guidance_body(repo_root, entries=entries),
        legacy_patterns=_CLAUDE_LEGACY_PATTERNS,
    )


def _selftest() -> None:
    repo_root = Path(__file__).resolve().parents[2]
    inline = always_on_rules(repo_root)
    for _, title in ALWAYS_ON:
        assert f"### {title}" in inline, f"missing inline title: {title}"

    with tempfile.TemporaryDirectory() as tmp:
        claude_md = Path(tmp) / "CLAUDE.md"
        legacy = (
            "# Personal Notes\n- Keep my custom rule\n\n"
            "## Caveman Mode\n\n@/old/skills/caveman/SKILL.md\n\ntrailing note\n\n"
            "## Commit Discipline\n\n@/old/skills/commit-discipline/SKILL.md\n\n"
            "## My Custom Section\nStay untouched.\n\n"
            "<!-- CODEGRAPH_START -->\nretired\n<!-- CODEGRAPH_END -->\n\n"
            "## Karpathy Guidelines\n@/old/skills/karpathy/SKILL.md\n\n"
            "## Research Hygiene\n@/old/skills/research-hygiene/SKILL.md"
        )
        claude_md.write_text(legacy, encoding="utf-8")
        sync_claude_guidance(claude_md, repo_root)
        first = claude_md.read_text(encoding="utf-8")

        assert "# Personal Notes\n- Keep my custom rule" in first
        assert "## My Custom Section\nStay untouched." in first
        assert "CODEGRAPH" not in first
        assert "Karpathy" not in first
        assert "/old/skills/" not in first
        assert first.count(FENCE_START) == 1 and first.count(FENCE_END) == 1
        for name, _ in ALWAYS_ON:
            assert f"@{repo_root / 'skills' / name / 'SKILL.md'}" in first

        sync_claude_guidance(claude_md, repo_root)
        assert claude_md.read_text(encoding="utf-8") == first, "not idempotent"

        subset = ALWAYS_ON[:2]
        sync_claude_guidance(claude_md, repo_root, entries=subset)
        shrunk = claude_md.read_text(encoding="utf-8")
        assert f"@{repo_root / 'skills' / ALWAYS_ON[2][0] / 'SKILL.md'}" not in shrunk

    print("global_rules.py --selftest: ok")


def main(argv: list[str]) -> int:
    if argv == ["--selftest"]:
        _selftest()
        return 0
    if len(argv) == 3 and argv[0] == "--sync-claude":
        sync_claude_guidance(argv[1], argv[2])
        return 0
    print(
        "usage: global_rules.py --selftest | --sync-claude <claude_md_path> <repo_root>",
        file=sys.stderr,
    )
    return 2


if __name__ == "__main__":
    raise SystemExit(main(sys.argv[1:]))
