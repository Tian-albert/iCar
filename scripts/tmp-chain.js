// 临时脚本：确认 queryStats 分类分支 payload 里有哪些字段
const fs = require('fs');
const src = fs.readFileSync('skills/icar/apis/queryStats.js', 'utf8');
const i = src.indexOf("focus: 'category'");
console.log('=== 分类分支 payload ===');
console.log(src.slice(i - 700, i + 260));
