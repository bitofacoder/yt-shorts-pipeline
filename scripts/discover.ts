import { fetchBilibili } from "../src/discover/bilibili.js";
import { rank } from "../src/discover/rank.js";
import { writeQueue } from "../src/discover/writeQueue.js";
import { ensureDirs } from "../src/lib/paths.js";

async function main() {
  ensureDirs();
  console.log("[discover] fetching candidates...");
  const results = await Promise.allSettled([
    fetchBilibili(50),
  ]);
  const all = results.flatMap((r, i) => {
    const platform = ["bilibili"][i];
    if (r.status === "rejected") {
      console.warn(`[${platform}] failed: ${r.reason}`);
      return [];
    }
    console.log(`[${platform}] ${r.value.length} candidates`);
    return r.value;
  });
  if (!all.length) {
    console.error("No candidates fetched. Check APIFY_TOKEN for douyin/kuaishou; bilibili should work without keys.");
    process.exit(1);
  }
  const scored = rank(all);
  const queuePath = writeQueue(scored, 15);
  console.log(`\n[discover] wrote ${queuePath}`);
  console.log("Edit the file: change [ ] to [x] for entries to process, then run: npm run process");
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
