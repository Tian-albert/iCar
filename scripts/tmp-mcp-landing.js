// 临时脚本：把 queryStats 的 landing 页改为分类专项页
//
// 平台按 mcp 的 _meta.ui.pagePath 打开页面（不是按 pagePath），
// 所以「带分类」和「不带分类」两种查询必须共用同一个 landing 页。
// pages/category 现在两种都能接住：
//   有 cat → 渲染分类明细
//   无 cat → 转回 pages/summary（全车总览）
const fs = require('fs');
const FILE = 'skills/icar/mcp.json';
const json = JSON.parse(fs.readFileSync(FILE, 'utf8'));

const api = json.apis.find(a => a.name === 'queryStats');
api._meta.ui.pagePath = 'pages/category/index';

fs.writeFileSync(FILE, `${JSON.stringify(json, null, 2)}\n`, 'utf8');
console.log('queryStats landing →', api._meta.ui.pagePath);
console.log('全部 landing:');
json.apis.forEach(a => console.log('  ', a.name.padEnd(14), a._meta.ui.pagePath));
