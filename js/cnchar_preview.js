import { app } from "../../scripts/app.js";

// ---------------- 汉字顺序输出：进度显示 + 起始组号 + 重置 ----------------
const SEQ_NODE = "ChineseCharSequence";

function refreshStatus(node, data) {
  const el = node._cncharStatus;
  if (!el) return;
  const wCount = node.widgets && node.widgets.find((w) => w.name === "汉字数量");
  const n = parseInt((wCount && wCount.value) || "20", 10) || 20;
  const total = (data && data.total) || 9901;
  const next = data && data.next_index != null ? data.next_index : 1;

  let txt;
  if (next > total) {
    txt = "已到末尾（共 " + total + " 字）｜ 填「起始组号」1 或点「重置」回到第 1 组";
  } else {
    const g = Math.floor((next - 1) / n) + 1;
    const e = Math.min(next + n - 1, total);
    const maxG = Math.floor((total - 1) / n) + 1;
    txt = "当前进度：第 " + g + " 组 · " + next + "–" + e + " 号 ／ 共 " + maxG + " 组";
  }
  el.textContent = txt;
}

app.registerExtension({
  name: "CNChar.Sequence.Status",
  async beforeRegisterNodeDef(nodeType, nodeData) {
    if (nodeData.name !== SEQ_NODE) return;

    const onNodeCreated = nodeType.prototype.onNodeCreated;
    nodeType.prototype.onNodeCreated = function () {
      const r = onNodeCreated ? onNodeCreated.apply(this, arguments) : undefined;
      const node = this;

      // 进度条
      const div = document.createElement("div");
      div.style.cssText = [
        "padding:6px 8px",
        "margin:2px 0",
        "font-size:12px",
        "line-height:1.5",
        "color:#8fd6a8",
        "background:#1b1b1b",
        "border:1px solid #333",
        "border-radius:6px",
        "white-space:pre-wrap",
        "box-sizing:border-box",
      ].join(";");
      div.textContent = "读取中…";
      node._cncharStatus = div;

      try {
        const w = node.addDOMWidget("进度", "CNCHAR_STATUS", div, { serialize: false });
        if (w) {
          w.computeSize = function (width) {
            return [width || node.size[0], 30];
          };
        }
      } catch (e) {
        console.warn("[CNChar] 进度条创建失败", e);
      }

      // 重置按钮
      let busy = false;
      const btn = node.addWidget("button", "重置到第 1 组", null, async () => {
        if (busy) return;
        busy = true;
        try {
          const res = await fetch("/cnchar/reset", { method: "POST" });
          if (!res.ok) throw new Error("HTTP " + res.status);
          node._cncharLastData = { total: 9901, next_index: 1 };
          refreshStatus(node, node._cncharLastData);
          btn.name = "已重置 ✓";
        } catch (e) {
          btn.name = "重置失败：" + e.message;
          console.warn("[CNChar] 重置失败", e);
        }
        node.setDirtyCanvas(true, true);
        setTimeout(() => {
          btn.name = "重置到第 1 组";
          busy = false;
          node.setDirtyCanvas(true, true);
        }, 1500);
      });

      // 切换「汉字数量」时，组号含义变了，同步刷新进度
      const wCount = node.widgets && node.widgets.find((w) => w.name === "汉字数量");
      if (wCount) {
        const orig = wCount.callback;
        wCount.callback = function () {
          if (orig) orig.apply(this, arguments);
          refreshStatus(node, node._cncharLastData);
        };
      }

      fetch("/cnchar/state")
        .then((r) => r.json())
        .then((d) => {
          node._cncharLastData = d;
          refreshStatus(node, d);
        })
        .catch(() => {});

      try {
        node.setSize([Math.max(node.size[0] || 0, 340), Math.max(node.size[1] || 0, 190)]);
      } catch (e) {}

      return r;
    };

    const onExecuted = nodeType.prototype.onExecuted;
    nodeType.prototype.onExecuted = function (message) {
      onExecuted ? onExecuted.apply(this, arguments) : null;
      const d = message && message.cnchar && message.cnchar[0];
      if (d) {
        this._cncharLastData = d;
        refreshStatus(this, d);
      }
      const resetFlag = message && message.cnchar_reset && message.cnchar_reset[0];
      if (resetFlag) {
        const w = this.widgets && this.widgets.find((x) => x.name === "起始组号");
        if (w) {
          w.value = 0;
          this.setDirtyCanvas(true, true);
        }
      }
    };

    const onConfigure = nodeType.prototype.onConfigure;
    nodeType.prototype.onConfigure = function () {
      const r = onConfigure ? onConfigure.apply(this, arguments) : undefined;
      const node = this;
      setTimeout(() => refreshStatus(node, node._cncharLastData), 60);
      return r;
    };
  },
});

// ---------------- 汉字文本预览：文本面板 ----------------
const PREVIEW_NODE = "ChineseCharShowText";

app.registerExtension({
  name: "CNChar.Sequence.TextPreview",
  async beforeRegisterNodeDef(nodeType, nodeData) {
    if (nodeData.name !== PREVIEW_NODE) return;

    const onNodeCreated = nodeType.prototype.onNodeCreated;
    nodeType.prototype.onNodeCreated = function () {
      const r = onNodeCreated ? onNodeCreated.apply(this, arguments) : undefined;
      const node = this;

      const wrap = document.createElement("div");
      wrap.style.cssText =
        "display:flex;flex-direction:column;gap:6px;width:100%;height:100%;padding:6px;box-sizing:border-box;";

      const bar = document.createElement("div");
      bar.style.cssText = "display:flex;gap:8px;align-items:center;flex:0 0 auto;";

      const copyBtn = document.createElement("button");
      copyBtn.textContent = "复制文本";
      copyBtn.style.cssText =
        "cursor:pointer;background:#2f2f2f;color:#ddd;border:1px solid #4a4a4a;border-radius:4px;padding:3px 10px;font-size:12px;";

      const tip = document.createElement("span");
      tip.style.cssText = "font-size:12px;color:#8a8a8a;";
      tip.textContent = "运行后显示";

      bar.appendChild(copyBtn);
      bar.appendChild(tip);

      const ta = document.createElement("textarea");
      ta.readOnly = true;
      ta.spellcheck = false;
      ta.placeholder = "运行一次，文本会出现在这里";
      ta.style.cssText = [
        "flex:1 1 auto",
        "min-height:180px",
        "width:100%",
        "background:#171717",
        "color:#e6e6e6",
        "border:1px solid #3a3a3a",
        "border-radius:6px",
        "padding:8px",
        "font-family:ui-monospace,Consolas,'Microsoft YaHei',monospace",
        "font-size:15px",
        "line-height:1.8",
        "resize:none",
        "box-sizing:border-box",
        "outline:none",
      ].join(";");

      wrap.appendChild(bar);
      wrap.appendChild(ta);

      node._cncharArea = ta;
      node._cncharTip = tip;

      copyBtn.onclick = async () => {
        try {
          await navigator.clipboard.writeText(ta.value);
        } catch (e) {
          ta.select();
          document.execCommand("copy");
        }
        tip.textContent = "已复制";
        setTimeout(() => {
          tip.textContent = "运行后显示";
        }, 1200);
      };

      try {
        const w = node.addDOMWidget("预览文本", "CNCHAR_TEXT", wrap, { serialize: false });
        if (w) {
          w.computeSize = function (width) {
            return [width || node.size[0], 300];
          };
        }
        node.setSize([Math.max(node.size[0] || 0, 400), Math.max(node.size[1] || 0, 380)]);
      } catch (e) {
        console.warn("[CNChar] DOM widget 创建失败", e);
      }

      return r;
    };

    const onExecuted = nodeType.prototype.onExecuted;
    nodeType.prototype.onExecuted = function (message) {
      onExecuted ? onExecuted.apply(this, arguments) : null;
      const t = message && message.text;
      if (this._cncharArea && Array.isArray(t)) {
        this._cncharArea.value = t.join("\n");
        if (this._cncharTip) this._cncharTip.textContent = "已更新";
        this.setDirtyCanvas(true, true);
      }
    };
  },
});