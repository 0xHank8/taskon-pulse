import assert from "node:assert/strict";
import test from "node:test";
import { buildWorkbook, sha256Hex, zipFiles } from "../lib/archive/export.mjs";

test("offline archive contains a valid workbook, evidence and manifest", async () => {
  const workbook = buildWorkbook([
    { name: "活动汇总", rows: [["活动", "参与人数"], ["示例", 1200]] },
    { name: "社媒任务", rows: [["任务", "实际增长"], ["X 关注", 800]] },
    { name: "小时数据", rows: [["时间", "数值"]] },
    { name: "预测", rows: [["状态", "P50"]] },
    { name: "预警", rows: [["级别", "信息"]] },
    { name: "运营措施", rows: [["类型", "备注"]] },
    { name: "证据索引", rows: [["证据", "文件"]] },
    { name: "AI提取记录", rows: [["模型", "置信度"]] },
  ]);
  assert.deepEqual([...workbook.slice(0, 2)], [0x50, 0x4b]);
  const workbookText = new TextDecoder().decode(workbook);
  assert.match(workbookText, /活动汇总/);
  assert.match(workbookText, /AI提取记录/);
  assert.match(workbookText, /worksheets\/sheet8\.xml/);

  const archive = zipFiles([
    { name: "taskon-pulse.xlsx", data: workbook },
    { name: "evidence/example/x/baseline.png", data: new Uint8Array([1, 2, 3]) },
    { name: "manifest.json", data: JSON.stringify({ schemaVersion: 1 }) },
    { name: "checksums.sha256", data: `${await sha256Hex(workbook)}  taskon-pulse.xlsx\n` },
  ]);
  const archiveText = new TextDecoder().decode(archive);
  assert.match(archiveText, /taskon-pulse\.xlsx/);
  assert.match(archiveText, /evidence\/example\/x\/baseline\.png/);
  assert.match(archiveText, /checksums\.sha256/);
});
