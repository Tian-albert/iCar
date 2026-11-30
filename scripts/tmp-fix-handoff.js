// 临时脚本：修复四个被改坏的文件 + 用正确方式补 handoff
//
// 背景：批量脚本把 handoff 插在 content 数组的 `]` **之后**，造成语法错误。
// 这里先把 `]` 之后的 handoff 挪回 `]` 之前（并补逗号），修好语法；
// 再对仍缺 handoff 的分支做同样的插入。
const fs = require('fs');
const path = require('path');

const DIR = 'skills-src/icar/apis';
const files = fs.readdirSync(DIR).filter(f => f.endsWith('.ts'));

function blockEnd(src, from) {
  let depth = 0;
  let started = false;
  for (let i = from; i < src.length; i++) {
    const ch = src[i];
    if (ch === '{') {
      depth++;
      started = true;
    } else if (ch === '}') {
      depth--;
      if (started && depth === 0) return i;
    }
  }
  return -1;
}

/** 把 `      ]\n      handoff: askHandoff` 修正成 `      ],\n      handoff: askHandoff` */
function fixTrailing(src) {
  return src.replace(
    /(\n\s*\])\n(\s*handoff:\s*askHandoff)/g,
    (m, bracket, handoff) => {
      const withComma = bracket.endsWith(',') ? bracket : bracket + ',';
      return `${withComma}\n${handoff}`;
    }
  );
}

/** 把 handoff 插到 `]` 之前（正确位置） */
function insertBefore(src, absBracket) {
  const lineStart = src.lastIndexOf('\n', absBracket) + 1;
  const indent = src.slice(lineStart, absBracket);
  const before = src.slice(0, lineStart);
  const after = src.slice(absBracket);
  const hasComma = /^\s*,/.test(after.slice(1));
  const bracket = hasComma ? ']' : '],';
  return before + indent + '      handoff: askHandoff\n' + indent + bracket + after.slice(1);
}

for (const f of files) {
  const file = path.join(DIR, f);
  let src = fs.readFileSync(file, 'utf8');
  const before = src;

  // 第一步：修语法（handoff 在 `]` 之后 → 挪到之前并补逗号）
  src = src.replace(
    /(\n\s*\])\n(\s*handoff:\s*askHandoff)/g,
    (m, bracket, handoff) => {
      const withComma = bracket.endsWith(',') ? bracket : bracket + ',';
      return `${withComma}\n${handoff}`;
    }
  );
  // 另一种形态：`]  handoff:` 同一行
  src = src.replace(/(\n\s*\])\s+(handoff:\s*askHandoff)/g, (m, bracket, handoff) => {
    const withComma = bracket.endsWith(',') ? bracket : bracket + ',';
    return `${withComma}\n      ${handoff}`;
  });

  let fixed = src !== before;
  let inserted = 0;

  // 第二步：仍缺 handoff 的分支，用正确方式插入
  for (let guard = 0; guard < 40; guard++) {
    const re = /isError: true/g;
    let m;
    let target = null;
    while ((m = re.exec(src))) {
      const before2 = src.slice(Math.max(0, m.index - 120), m.index);
      const retIdx = before2.lastIndexOf('return {');
      if (retIdx < 0) continue;
      const start = Math.max(0, m.index - 120) + retIdx + 'return '.length;
      const end = blockEnd(src, start);
      if (end < 0) continue;
      const block = src.slice(start, end + 1);
      if (block.includes('handoff')) continue;
      target = { start, end, block };
      break;
    }
    if (!target) break;

    const contentEnd = target.block.lastIndexOf(']');
    if (contentEnd < 0) break;
    src = insertBefore(src, target.start + contentEnd);
    inserted++;
  }

  if (fixed || inserted) {
    fs.writeFileSync(file, src, 'utf8');
    console.log(`${f}: 修语法 ${fixed ? '是' : '否'}，补 ${inserted} 处`);
  }
}
