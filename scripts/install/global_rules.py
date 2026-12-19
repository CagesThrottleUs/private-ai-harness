"""Always-on rules that every host's global guidance block embeds.

Hosts that cannot @-import a file (Codex, Copilot, opencode) embed the body of
each rule skill here, so skills/<name>/SKILL.md stays the single source.
Claude Code @-imports the same SKILL.md from ~/.claude/CLAUDE.md instead.
"""

from pathlib import Path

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


def skill_body(repo_root, name):
    text = (Path(repo_root) / "skills" / name / "SKILL.md").read_text(encoding="utf-8")
    if text.startswith("---"):
        text = text.split("---", 2)[2]
    return text.strip()


def always_on_rules(repo_root):
    return "\n\n".join(
        f"### {title}\n\n{skill_body(repo_root, name)}" for name, title in ALWAYS_ON
    )
