# 来源与修改

`validation.js`、`json.js`、`media.js` 来自 solar-42/fddm 的 scripts/lib/catalog.mjs、json.mjs、media.mjs（Apache-2.0），本轮仅提取浏览器需要的纯数据验证，替换 Node 哈希为已有 noble SHA-256、Buffer 字节计数为 TextEncoder。原代码核对提交 fe0bb7a676d9f4dbaefd9335313e9df23350d02d；许可随附于 licenses/。

`schemas.js` 由 pwa/scripts/generate-catalog-validators.mjs 从仓库 v1/v2 record 和 v3 protocol JSON Schema 生成（Apache-2.0），仅包含结构校验，无演出数据；无运行时 eval／远端 Schema 请求。随附 ucs2length.js、formats.js、equal.js 为 AJV 8.20.0 / ajv-formats 3.0.1 / fast-deep-equal 的 MIT 许可运行时，代码只增加 ESM 导出包装。Schema 变动须显式重新生成并回归。
