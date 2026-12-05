# -*- coding: utf-8 -*-
"""
汉字顺序输出节点包
------------------
唯一编号体系：字库（chars_freq.txt，9901 个汉字，按使用频次降序）
第 1 行 = 1 号字，第 2 行 = 2 号字 …… 序号与汉字一一对应，固定不变。

节点行为只有一种：每次从上次停下的位置继续取 N 个汉字，一字一行。
组号 = (起始编号 - 1) // N + 1，由编号和每组字数推导，不单独存储，因此永远不会错位。
"""

import json
import os
import threading
import time

NODE_DIR = os.path.dirname(os.path.abspath(__file__))
CHARS_FILE = os.path.join(NODE_DIR, "chars_freq.txt")
STATE_FILE = os.path.join(NODE_DIR, "state.json")

_LOCK = threading.RLock()


def _load_all_chars():
    with open(CHARS_FILE, "r", encoding="utf-8") as f:
        return [c for c in f.read().splitlines() if c.strip()]


ALL_CHARS = _load_all_chars()
TOTAL = len(ALL_CHARS)


def _default_state():
    return {"next_index": 1, "updated": ""}


def _read_state():
    if not os.path.isfile(STATE_FILE):
        return _default_state()
    try:
        with open(STATE_FILE, "r", encoding="utf-8") as f:
            data = json.load(f)
        st = _default_state()
        st["next_index"] = int(data.get("next_index", 1))
        st["updated"] = str(data.get("updated", ""))
        return st
    except Exception:
        return _default_state()


def _write_state(state):
    state["updated"] = time.strftime("%Y-%m-%d %H:%M:%S")
    tmp = STATE_FILE + ".tmp"
    with open(tmp, "w", encoding="utf-8") as f:
        json.dump(state, f, ensure_ascii=False, indent=2)
    os.replace(tmp, STATE_FILE)


# 供前端「重置」按钮与进度显示使用；不在 ComfyUI 环境里时静默跳过
try:
    from aiohttp import web
    from server import PromptServer

    @PromptServer.instance.routes.post("/cnchar/reset")
    async def _cnchar_reset(request):
        with _LOCK:
            _write_state(_default_state())
        return web.json_response({"ok": True, "next_index": 1, "total": TOTAL})

    @PromptServer.instance.routes.get("/cnchar/state")
    async def _cnchar_state(request):
        with _LOCK:
            st = _read_state()
        return web.json_response({"ok": True, "total": TOTAL, "next_index": st["next_index"]})
except Exception:
    pass


class ChineseCharSequence:
    """按固定编号顺序输出一组汉字。"""

    CATEGORY = "汉字序列"
    FUNCTION = "run"
    RETURN_TYPES = ("STRING", "STRING", "INT", "INT", "INT", "STRING")
    RETURN_NAMES = ("带序号文本", "纯汉字", "起始序号", "结束序号", "本组字数", "状态")
    OUTPUT_NODE = True

    @classmethod
    def INPUT_TYPES(cls):
        return {
            "required": {
                "汉字数量": (["10", "20", "50", "100"], {"default": "20"}),
                "起始组号": (
                    "INT",
                    {
                        "default": 0,
                        "min": 0,
                        "max": 1000,
                        "step": 1,
                        "tooltip": "0 = 接续上次；填 1 从第 1 组开始，填 10 从第 10 组开始。运行后会自动归零。",
                    },
                ),
            }
        }

    @classmethod
    def IS_CHANGED(cls, **kwargs):
        # 每次都重新执行，保证编号持续向前推进
        return float("nan")

    def run(self, **kwargs):
        n = int(kwargs.get("汉字数量", "20"))
        from_group = int(kwargs.get("起始组号", 0))
        n = max(1, n)

        with _LOCK:
            state = _read_state()
            jumped = from_group > 0

            if jumped:
                start = (from_group - 1) * n + 1
            else:
                start = state["next_index"]

            if start < 1:
                start = 1

            max_group = (TOTAL - 1) // n + 1

            if start > TOTAL:
                if jumped:
                    msg = "第 {} 组超出范围：每组 {} 字时共 {} 组（最多 {} 号）。".format(
                        from_group, n, max_group, TOTAL
                    )
                else:
                    msg = "已到字库末尾（共 {} 号）。点「重置到第 1 组」或把「起始组号」填 1 重新开始。".format(TOTAL)
                return {
                    "ui": {"text": [msg], "cnchar_reset": [1]},
                    "result": ("", "", 0, 0, 0, msg),
                }

            count = min(n, TOTAL - start + 1)
            indexes = list(range(start, start + count))
            chars = [ALL_CHARS[i - 1] for i in indexes]

            state["next_index"] = start + count
            _write_state(state)

        group_no = (start - 1) // n + 1
        next_index = state["next_index"]
        next_group = (next_index - 1) // n + 1

        text = "\n".join("{:>4}. {}".format(i, c) for i, c in zip(indexes, chars))
        plain = "\n".join(chars)

        if next_index > TOTAL:
            tail = "已到字库末尾（共 {} 号）".format(TOTAL)
        else:
            tail = "下次第 {} 组从 {} 号开始".format(next_group, next_index)

        info = "第 {} 组 ｜ {}–{} 号 ｜ {}".format(group_no, indexes[0], indexes[-1], tail)

        return {
            "ui": {
                "text": [text],
                "cnchar": [
                    {
                        "group": group_no,
                        "start": indexes[0],
                        "end": indexes[-1],
                        "next_index": next_index,
                        "next_group": next_group,
                        "total": TOTAL,
                        "count": len(chars),
                        "max_group": max_group,
                    }
                ],
                "cnchar_reset": [1 if jumped else 0],
            },
            "result": (text, plain, indexes[0], indexes[-1], len(chars), info),
        }


class ChineseCharShowText:
    """文本预览：把上游文本显示在节点面板上。"""

    CATEGORY = "汉字序列"
    FUNCTION = "show"
    RETURN_TYPES = ("STRING",)
    RETURN_NAMES = ("文本",)
    OUTPUT_NODE = True

    @classmethod
    def INPUT_TYPES(cls):
        return {"required": {"text": ("STRING", {"forceInput": True})}}

    def show(self, text):
        return {"ui": {"text": [text]}, "result": (text,)}


NODE_CLASS_MAPPINGS = {
    "ChineseCharSequence": ChineseCharSequence,
    "ChineseCharShowText": ChineseCharShowText,
}

NODE_DISPLAY_NAME_MAPPINGS = {
    "ChineseCharSequence": "汉字顺序输出",
    "ChineseCharShowText": "汉字文本预览",
}

WEB_DIRECTORY = "./js"

__all__ = ["NODE_CLASS_MAPPINGS", "NODE_DISPLAY_NAME_MAPPINGS", "WEB_DIRECTORY"]