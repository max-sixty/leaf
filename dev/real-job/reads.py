"""Lists what a review's session read of Leaf, in order, from its transcript.

    uv run python dev/real-job/reads.py <run> <side> <reads-by-hand.json>

`reads-by-hand.json` names, for each tool call `"<call>.<tool>"`, the parts of its output in
order as `[name, first words, who sent it there, what used it]`. A part runs to the next one's
first words. A part whose name is null isn't Leaf's, and is counted but not listed. Tokens are
worked out: what the next call wrote to the cache, less the call's own output, shared by the
characters of everything that came back, a picture counting as `costs.PICTURE` tokens.

It also lists each check Leaf ran after a turn, with its prompt split into its parts.
"""

import json
import sys
from pathlib import Path

from costs import PICTURE, read_session, size
from score import lines


def outputs(side: Path) -> dict:
    found = {}
    for record in lines(next((side / "claude").glob("*.jsonl"))):
        content = (record.get("message") or {}).get("content")
        for part in content if isinstance(content, list) else []:
            if part.get("type") == "tool_result":
                found[part["tool_use_id"]] = part["content"]
            elif part.get("type") == "text" and part["text"].startswith("Base dir"):
                found["skill"] = part["text"]
    return found


def told(side: Path) -> dict:
    """What Leaf's hooks added to the conversation, by the call that first read it, with
    the length of the person's message it came with."""
    found, seen, message = {}, set(), 0
    for record in lines(next((side / "claude").glob("*.jsonl"))):
        said = record.get("message") or {}
        added = record.get("attachment") or {}
        if record.get("type") == "assistant":
            seen.add(said["id"])
        elif isinstance(said.get("content"), str):
            message = len(said["content"])
        elif added.get("type") == "hook_additional_context":
            found[len(seen)] = (len("".join(added["content"])), message)
    return found


def checks(side: Path) -> list[dict]:
    """Each turn-end check, and the call that wrote its thread, if one did."""
    rows, prompt = [], ""
    path = next((side / "claude").rglob("calls.jsonl.record"), None)
    for record in lines(path) if path else []:
        said, call = record.get("message") or {}, record.get("attachment") or {}
        if record.get("type") == "user":
            content = said["content"]
            prompt += (
                content
                if isinstance(content, str)
                else "".join(part.get("text", "") for part in content)
            )
        elif record.get("type") == "assistant":
            content = said["content"]
            answer = content if isinstance(content, str) else content[0]["text"]
        elif "sent" in call:
            prompt = ""
        elif "came" in call:
            usage = call["came"]["usage"]
            tokens = {
                "input": usage["input_tokens"],
                "cache_written": usage["cache_creation_input_tokens"],
                "cache_read": usage["cache_read_input_tokens"],
                "output": usage["output_tokens"],
            }
            if call["source"] != "fork":
                rows[-1]["thread_writer"] = {
                    "tokens": tokens, "prompt_characters": len(prompt),
                }  # fmt: skip
                continue
            cuts = [
                0,
                prompt.index("## Leaf's guidance for asking"),
                prompt.index("## Page state"),
                prompt.index("What the page says now"),
                prompt.index("Reply with only this JSON"),
                len(prompt),
            ]
            names = ["rules", "guidance", "page_facts", "page_text", "answer_form"]
            found = json.loads(answer)
            rows.append(
                {
                    "at": record["timestamp"][11:19],
                    "tokens": tokens,
                    "prompt_characters": {
                        **{
                            name: end - start
                            for name, start, end in zip(
                                names, cuts, cuts[1:], strict=False
                            )
                        },
                        "all": len(prompt),
                    },
                    "asks": len(found["asks"]),
                    "findings": len(found["findings"]),
                }
            )
    return rows


def main(run: Path, label: str, by_hand: dict) -> dict:
    calls, *_ = read_session(run / label)
    found = outputs(run / label)
    hooks = told(run / label)
    rows = []
    for number, call in enumerate(calls[:-1]):
        tools = [part for _, part in call["parts"] if part["type"] == "tool_use"]
        told_next = hooks.get(number + 1)
        if not tools and not told_next:
            continue
        backs = [found[tool["id"]] for tool in tools]
        backs = [
            found["skill"] if tool["name"] == "Skill" else back
            for tool, back in zip(tools, backs, strict=True)
        ]
        wrote = calls[number + 1]["usage"]["cache_creation_input_tokens"]
        # A turn's last words come back as a read that nobody paid to write.
        room = max(0, wrote - (call["usage"]["output_tokens"] if tools else 0))
        hook, message = told_next or (0, 0)
        came = sum(size(back) for back in backs) + hook + (0 if tools else message)
        rate = room / came
        for tool, back in enumerate(backs):
            parts = by_hand["parts"].get(f"{number}.{tool}")
            if not parts:
                continue
            if isinstance(back, list) and any(p["type"] == "image" for p in back):
                spans = [(parts[0], None)]
            else:
                text = back if isinstance(back, str) else back[0]["text"]
                starts, seen = [], 0
                for part in parts:
                    seen = text.index(part[1], seen)
                    starts.append(seen)
                starts[0] = 0
                ends = [*starts[1:], len(text)]
                spans = [
                    (part, end - start)
                    for part, start, end in zip(parts, starts, ends, strict=True)
                ]
            for (name, _, sent, used), length in spans:
                if name is None:
                    continue
                rows.append(
                    {
                        "call": number,
                        "read": name,
                        "characters": length,
                        "tokens": round((length or PICTURE * 3) * rate),
                        "before_first_page": number < by_hand["first_page"],
                        "sent_by": sent,
                        "used_by": used,
                    }
                )
        if hook:
            rows.append(
                {
                    "call": f"before {number + 1}",
                    "read": "a message from Leaf's hook",
                    "characters": hook,
                    "tokens": round(hook * rate),
                    "before_first_page": False,
                    "sent_by": "Leaf put it there",
                    "used_by": "after the first page",
                }
            )
    return {"reads": rows, "checks": checks(run / label)}


if __name__ == "__main__":
    by_hand = json.loads(Path(sys.argv[3]).read_text())
    print(json.dumps(main(Path(sys.argv[1]), sys.argv[2], by_hand), indent=1))
