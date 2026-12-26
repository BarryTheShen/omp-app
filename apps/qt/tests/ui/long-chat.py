#!/usr/bin/env python3
"""Writes a long chat as omp's session file, for the UI test of reading older messages: TURNS turns, each a question,
a lead-in with a `read` call and its result, and an answer numbered as its turn ("Answer 150" is the newest).

    python3 long-chat.py <folder the chat belongs to> [<first words of each question>] [<session id>] \
        > <sessions dir>/<time>_<session id>.jsonl

The list names the chat by its first question ("<first words> 1: what is in file 1?"). No title line is written: omp's
has a fixed, padded form it checks before it resumes a chat.
"""
import json
import sys
import uuid
from datetime import datetime, timedelta, timezone

# About 1.9 MB: more than the 1 MB window the app reads first, so older messages remain to read.
TURNS = 800
folder = sys.argv[1]
words = sys.argv[2] if len(sys.argv) > 2 else "Question"
start = datetime.now(timezone.utc) - timedelta(hours=3)
# The session's id, which omp's file name repeats: given, so a test can name the chat (an omp-app:// link), else new.
session_id = sys.argv[3] if len(sys.argv) > 3 else str(uuid.uuid4())
parent = None
serial = 0
clock = start


def stamp() -> str:
    return clock.strftime("%Y-%m-%dT%H:%M:%S.") + f"{clock.microsecond // 1000:03d}Z"


def entry(kind: str, **fields) -> None:
    global parent, serial, clock
    serial += 1
    clock += timedelta(seconds=2)
    entry_id = f"{serial:08x}"
    print(json.dumps({"type": kind, "id": entry_id, "parentId": parent, "timestamp": stamp(), **fields}))
    parent = entry_id


def message(role: str, content, **more) -> None:
    entry("message", message={"role": role, "content": content, "timestamp": int(clock.timestamp() * 1000), **more})


print(json.dumps({"type": "session", "version": 3, "id": session_id, "timestamp": stamp(), "cwd": folder}))
# The model the chat was made with: omp opens a chat with it (the test server's fake model).
entry("model_change", model="fake/fake-model")
entry("thinking_level_change", thinkingLevel="high")
for turn in range(1, TURNS + 1):
    message("user", [{"type": "text", "text": f"{words} {turn}: what is in file {turn}?"}])
    call = f"call_{turn}"
    message("assistant", [
        {"type": "text", "text": f"Reading file {turn}:"},
        {"type": "toolCall", "id": call, "name": "read", "arguments": {"path": f"src/file-{turn}.ts"}},
    ], stopReason="toolUse")
    message("toolResult", [{"type": "text", "text": f"export const value{turn} = {turn};\n" * 40}],
            toolCallId=call, toolName="read", isError=False)
    message("assistant", [{"type": "text", "text": f"Answer {turn}: file {turn} exports **value{turn}**."}],
            stopReason="stop")
# A turn of several tools, each with its intent and a result with details, for the cards' bodies (Alt+O opens them).
message("user", [{"type": "text", "text": f"{words} tools: check the app"}])
calls = [
    ("bash", {"command": "bun test tools/", "cwd": "/w/app", "timeout": 60, "i": "Running the tests: tools"},
     "82 pass\n0 fail", {"wallTimeMs": 1220}, False),
    ("edit", {"input": "[src/app.ts#1A2B]\nreplace 3..3\n+const a = 2;", "i": "Changing the value: src/app.ts"},
     "Updated src/app.ts",
     {"diff": "@@ -3,2 +3,2 @@\n-const a = 1;\n+const a = 2;\n export { a };", "firstChangedLine": 3, "path": "src/app.ts"},
     False),
    ("todo", {"op": "init", "list": [{"phase": "Build", "items": ["Port renderers", "Draw cards"]}],
              "i": "Planning the cards"},
     "ok", {"phases": [{"name": "Build", "tasks": [{"content": "Port renderers", "status": "completed"},
                                                   {"content": "Draw cards", "status": "in_progress"}]},
                       {"name": "Check", "tasks": [{"content": "Look at them", "status": "pending"}]}]}, False),
    ("grep", {"pattern": "value79", "path": "src", "i": "Finding the value"},
     "\n".join(f"src/file-79{n}.ts:1:export const value79{n} = 79{n};" for n in range(10)),
     {"matchCount": 10, "fileCount": 10}, False),
    ("read", {"path": "src/missing.ts", "i": "Reading a file that is not there"}, "ENOENT: no such file", None, True),
]
message("assistant", [{"type": "text", "text": "Checking the app:"}] + [
    {"type": "toolCall", "id": f"tools_{n}", "name": name, "arguments": args} for n, (name, args, *_rest) in enumerate(calls)
], stopReason="toolUse")
for n, (name, _args, output, details, failed) in enumerate(calls):
    message("toolResult", [{"type": "text", "text": output}], toolCallId=f"tools_{n}", toolName=name, isError=failed,
            **({"details": details} if details else {}))
message("assistant", [{"type": "text", "text": "Checked."}], stopReason="stop")
# The newest question came from a side panel: it carries a page it mentioned and what was open in the editor, which the
# chat shows as tags over the message, never as its text (the blocks as `withMentions` and `withHostContext` write them).
mentioned = ('<mentions source="siyuan">\nPages the person mentioned:\n'
             '<mention title="Birthday menu" uri="siyuan://blocks/20261118234433-s84elov">\nCake and tea.\n</mention>\n'
             '</mentions>')
opened = ('<host-context host="vscode" kind="file" title="app.ts" uri="src/app.ts#L3-7">\n'
          '<selection>\nconst a = 1;\n</selection>\n</host-context>')
message("user", [{"type": "text", "text": f"{words} last: sum it up\n\n{mentioned}\n\n{opened}"}])
message("assistant", [{"type": "text", "text": "Summed up."}], stopReason="stop")
# The newest turn: your words as Markdown, and a reply taller than the window with a heading at its top, code blocks
# (their colours and Copy), links to two files of the folder (a picture the scenario puts there) and one outside it,
# and at its foot a link back up to the heading.
message("user", [{"type": "text", "text": f"{words} links: show **the links**"}])
code = "\n".join(f'export const value{n}: number = add({n}, "two"); // line {n}' for n in range(1, 61))
links = (
    "## Notes\n\nThe checks of the app, as code:\n\n"
    f"```ts\n{code}\n```\n\n"
    "```bash\nls -la # list the folder\n```\n\n"
    "[README.md](README.md)\n\n[qt-picture.png](qt-picture.png)\n\n[A secret](../../etc/passwd)\n\n[Back to the notes](#notes)"
)
message("assistant", [{"type": "text", "text": links}], stopReason="stop")
