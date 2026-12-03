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
