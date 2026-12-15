import { test } from "node:test";
import assert from "node:assert/strict";
import { checkFileName } from "../src/filename.js";

const registration = { name: "Nguyễn Văn Đạt", delegateType: "vn" };
const data = { entity: "Hà Nội", members: [{ full_name: "Trần An", entity: "NEU" }, { full_name: "Lê Bình", entity: "FHN" }] };
test("Vietnam ID file names normalize accents, case, spaces and extensions", () => {
  assert.deepEqual(checkFileName("id_front", "  NGUYEN VAN DAT  -  Ha Noi - FRONT.JPG", registration, data), { nameOk: true, expectedName: "Nguyễn Văn Đạt - Hà Nội - Front" });
  assert.equal(checkFileName("id_back", "Nguyen Van Dat - Ha Noi - Front.pdf", registration, data).nameOk, false);
  assert.equal(checkFileName("id_back", "Nguyen Van Dat - NEU - Back.pdf", registration, data).nameOk, false);
  assert.equal(checkFileName("id_front", null, registration, data).nameOk, null);
});
test("member names and unchecked IDG kinds", () => {
  assert.equal(checkFileName("id_front_2", "Tran An - NEU - Front.png", registration, data).nameOk, true);
  assert.equal(checkFileName("id_back_3", "Le Binh - FHN - Back.jpg", registration, data).nameOk, true);
  for (const kind of ["id_front", "passport", "portrait", "newbie_letter"]) assert.deepEqual(checkFileName(kind, "anything.jpg", { ...registration, delegateType: "idg" }, data), { nameOk: null, expectedName: null });
});
