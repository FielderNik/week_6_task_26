#!/usr/bin/env python3
import argparse
import json
import re
from pathlib import Path
from typing import Any


def main() -> None:
    parser = argparse.ArgumentParser(description="Validate Day 25 RAG chat sources and task memory from saved chat JSON files")
    parser.add_argument("--chat-json", action="append", required=True, help="Saved chat JSON file from chat_template/dialogs")
    parser.add_argument("--min-user-messages", type=int, default=10)
    parser.add_argument("--max-user-messages", type=int, default=15)
    parser.add_argument("--expected-scenarios", type=int, default=2)
    parser.add_argument("--report-path", default="reports/private/day25_rag_memory_evaluation.md")
    args = parser.parse_args()

    rows: list[dict[str, Any]] = []
    failures: list[str] = []

    for chat_path_text in args.chat_json:
        chat_path = Path(chat_path_text)
        chat = json.loads(chat_path.read_text(encoding="utf-8"))
        row = validate_chat(chat_path, chat, args.min_user_messages, args.max_user_messages)
        rows.append(row)
        failures.extend(row["failures"])

    if args.expected_scenarios > 0 and len(rows) != args.expected_scenarios:
        failures.append(f"Expected {args.expected_scenarios} scenario chats, got {len(rows)}")

    write_report(Path(args.report_path), rows, failures)
    print(
        json.dumps(
            {
                "scenarios": len(rows),
                "failures": failures,
                "report_path": args.report_path,
            },
            ensure_ascii=False,
            indent=2,
        )
    )

    if failures:
        raise SystemExit(1)


def validate_chat(chat_path: Path, chat: dict[str, Any], min_user_messages: int, max_user_messages: int) -> dict[str, Any]:
    failures: list[str] = []
    messages = chat.get("messages") if isinstance(chat.get("messages"), list) else []
    user_messages = [message for message in messages if message.get("role") == "user"]
    assistant_messages = [message for message in messages if message.get("role") == "assistant"]
    memory = chat.get("ragTaskMemory") if isinstance(chat.get("ragTaskMemory"), dict) else {}
    rag_mode = chat.get("ragMode")

    if rag_mode != "on":
        failures.append(f"{chat_path}: ragMode must be on")

    if len(user_messages) < min_user_messages or len(user_messages) > max_user_messages:
        failures.append(
            f"{chat_path}: expected {min_user_messages}-{max_user_messages} user messages, got {len(user_messages)}"
        )

    uncited_answers = []
    for index, message in enumerate(assistant_messages, start=1):
        content = str(message.get("content") or "")
        if "Источники:" not in content:
            uncited_answers.append(index)
            continue
        if "Нет релевантных источников выше порога" not in content and not has_source_reference(content):
            uncited_answers.append(index)

    if uncited_answers:
        failures.append(f"{chat_path}: assistant answers without source references: {uncited_answers}")

    if not str(memory.get("goal") or "").strip():
        failures.append(f"{chat_path}: ragTaskMemory.goal is empty")

    remembered_items_count = sum(
        len(memory.get(key) if isinstance(memory.get(key), list) else [])
        for key in ("clarifiedFacts", "constraints", "terms", "openQuestions")
    )
    if remembered_items_count == 0:
        failures.append(f"{chat_path}: ragTaskMemory has no clarified facts, constraints, terms, or open questions")

    return {
        "path": str(chat_path),
        "title": str(chat.get("title") or ""),
        "user_messages": len(user_messages),
        "assistant_messages": len(assistant_messages),
        "rag_mode": rag_mode,
        "memory_goal": str(memory.get("goal") or ""),
        "remembered_items_count": remembered_items_count,
        "uncited_answers": uncited_answers,
        "failures": failures,
    }


def has_source_reference(content: str) -> bool:
    return bool(re.search(r"source:\s*.+?;\s*section:\s*.+?;\s*chunk_id:\s*\S+", content))


def write_report(path: Path, rows: list[dict[str, Any]], failures: list[str]) -> None:
    lines = [
        "# Day 25 RAG Memory Evaluation",
        "",
        "This file is private and may contain local scenario names or saved chat paths.",
        "",
        "| Chat | User Messages | Assistant Messages | RAG | Memory Goal | Memory Items | Uncited Answers |",
        "| --- | ---: | ---: | --- | --- | ---: | --- |",
    ]

    for row in rows:
        lines.append(
            "| {title} | {user_messages} | {assistant_messages} | {rag_mode} | {memory_goal} | {items} | {uncited} |".format(
                title=escape_table(str(row["title"] or row["path"])),
                user_messages=row["user_messages"],
                assistant_messages=row["assistant_messages"],
                rag_mode=row["rag_mode"],
                memory_goal=escape_table(row["memory_goal"] or "empty"),
                items=row["remembered_items_count"],
                uncited=", ".join(str(item) for item in row["uncited_answers"]) or "none",
            )
        )

    if failures:
        lines.extend(["", "## Failures", ""])
        lines.extend(f"- {failure}" for failure in failures)

    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text("\n".join(lines), encoding="utf-8")


def escape_table(value: str) -> str:
    return value.replace("|", "\\|").replace("\n", " ").strip()


if __name__ == "__main__":
    main()
