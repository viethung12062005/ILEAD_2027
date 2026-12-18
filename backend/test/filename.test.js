import { test } from "node:test";
import assert from "node:assert/strict";
import { canonicalIdName } from "../src/filename.js";

const reg = { name: "Nguyễn Văn Đạt" };
const data = { entity: "Hà Nội", members: [{ full_name: "Trần An", entity: "NEU" }, { full_name: "Lê Bình", entity: "FHN" }] };
test("canonical ID names use each person's details and a safe extension", () => {
  assert.equal(canonicalIdName("id_front", "anything.JPEG", reg, data, "jpg"), "Nguyễn Văn Đạt - Hà Nội - Front.JPEG");
  assert.equal(canonicalIdName("id_back_2", "wrong.jpg", reg, data, "jpg"), "Trần An - NEU - Back.jpg");
  assert.equal(canonicalIdName("id_front_3", "../../bad.exe", reg, data, "png"), "Lê Bình - FHN - Front.png");
  assert.equal(canonicalIdName("payment_proof", "x.jpg", reg, data, "jpg"), null);
});

test("portrait, HR Approval and passport pages get server-made names too", () => {
  assert.equal(canonicalIdName("portrait", "x.jpg", reg, data, "jpg"), "Nguyễn Văn Đạt - Hà Nội - Portrait.jpg");
  assert.equal(canonicalIdName("portrait_2", "me.PNG", reg, data, "png"), "Trần An - NEU - Portrait.PNG");
  assert.equal(canonicalIdName("hr_approval", "letter.pdf", reg, data, "pdf"), "Nguyễn Văn Đạt - Hà Nội - HR Approval.pdf");
  assert.equal(canonicalIdName("hr_approval_3", "a.doc", reg, data, "docx"), "Lê Bình - FHN - HR Approval.docx");
  const idg = { entity: undefined, nation: "Brazil" };
  assert.equal(canonicalIdName("passport", "scan.jpg", { name: "Ana Souza" }, idg, "jpg", 1), "Ana Souza - Brazil - Passport 1.jpg");
  assert.equal(canonicalIdName("passport", "scan.jpg", { name: "Ana Souza" }, idg, "jpg", 2), "Ana Souza - Brazil - Passport 2.jpg");
  assert.equal(canonicalIdName("newbie_letter", "n.pdf", { name: "Ana Souza" }, idg, "pdf"), "Ana Souza - Brazil - HR Approval.pdf");
});

test("an unrecognised file type never gives a .undefined name", () => {
  const reg = { name: "An Tran" };
  assert.equal(canonicalIdName("portrait", "me.heic", reg, { entity: "FHN" }), "An Tran - FHN - Portrait.heic");
  assert.equal(canonicalIdName("portrait", "me", reg, { entity: "FHN" }), "An Tran - FHN - Portrait");
});
