改了什么
-----------

一句话说清这个 PR 要让程序变成什么样。

为什么要改
-----------

如果是修 bug：先说怎么复现、根因在哪一行/哪个函数。
如果是加功能：先说使用场景，再说做法。

自检
-----

- [ ] `node build/run_tests.mjs` 全绿
- [ ] 装了开发依赖的话：`npm run lint` 与 `npm run smoke` 也全绿
- [ ] 改了 `app/` 就重建了产物：`python build/build_single.py`，并把 `index.html` 一起提交
- [ ] 新增/修改了计算口径的话，同步改了 `build/verify_*.mjs` 里的手算期望值
- [ ] 没有提交真实档案、口令、API Key、写死的域名
- [ ] 如果动了 `schema.js`，说明老数据怎么兼容（`normalize()` 里补了什么）

说明
-----

界面改动请贴截图（示例数据下的即可，别用真实病历）。
