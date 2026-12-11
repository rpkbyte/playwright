// @ts-check
const { test, expect } = require('@playwright/test');

/**
 * CONFIGURATION:
 */
const POST_URL = 'https://www.instagram.com/p/Df4AJ9eqjlE/';
const TARGET_HASHTAG = '#ScoutIsTheBoss'; // '#QaziIsTheBoss'
const MAX_SCROLLS = 30; // Number of infinite scrolls

test('Count Instagram Comments with Infinite Scroll', async ({ page }) => {
  test.setTimeout(180000); // 3 minutes timeout

  console.log(`\n=============================================================`);
  console.log(`📌 Post URL: ${POST_URL}`);
  console.log(`🔍 Counting Hashtag: ${TARGET_HASHTAG}`);
  console.log(`📜 Target Scrolls: ${MAX_SCROLLS}`);
  console.log(`=============================================================\n`);

  await page.goto(POST_URL, { waitUntil: 'domcontentloaded', timeout: 45000 });
  await page.waitForTimeout(3000);

  // Close popup if any
  const closeBtn = page.locator('div[role="dialog"] svg[aria-label="Close"], svg[aria-label="Close"]');
  if (await closeBtn.count() > 0) {
    await closeBtn.first().click().catch(() => {});
    await page.waitForTimeout(1000);
  }

  const commentsMap = new Map();

  async function extractVisibleComments() {
    const items = await page.evaluate(() => {
      const results = [];
      const commentLinks = Array.from(document.querySelectorAll('a[href*="/c/"]'));

      commentLinks.forEach(link => {
        const href = link.getAttribute('href') || '';
        const match = href.match(/\/c\/(\d+)\//);
        const commentId = match ? match[1] : href;

        let curr = link;
        let bestRow = null;
        for (let i = 0; i < 8; i++) {
          if (!curr) break;
          if (curr.innerText && curr.querySelectorAll('a').length >= 2) {
            bestRow = curr;
          }
          curr = curr.parentElement;
        }

        if (bestRow) {
          const links = Array.from(bestRow.querySelectorAll('a'));
          const authorLink = links.find(a => {
            const h = a.getAttribute('href') || '';
            return h.startsWith('/') && !h.includes('/p/') && !h.includes('/explore/') && !h.includes('/tags/');
          });

          const author = authorLink ? authorLink.innerText.trim() : 'Unknown';
          const time = link.innerText.trim();
          const cleanText = bestRow.innerText
            .replace(author, '')
            .replace(time, '')
            .replace(/\bLike\b/g, '')
            .replace(/\bReply\b/g, '')
            .replace(/\bSee translation\b/g, '')
            .replace(/\b\d+\s*likes\b/gi, '')
            .trim();

          results.push({
            commentId,
            author,
            time,
            text: cleanText || bestRow.innerText
          });
        }
      });
      return results;
    });

    for (const it of items) {
      if (!commentsMap.has(it.commentId)) {
        commentsMap.set(it.commentId, it);
      }
    }
  }

  console.log('🔄 Continuous scrolling & extracting...');
  for (let s = 1; s <= MAX_SCROLLS; s++) {
    await extractVisibleComments();

    await page.evaluate(() => {
      const containers = Array.from(document.querySelectorAll('div')).filter(el => {
        const style = window.getComputedStyle(el);
        return (style.overflowY === 'auto' || style.overflowY === 'scroll') && el.scrollHeight > el.clientHeight && el.clientHeight > 100;
      });
      if (containers.length > 0) {
        containers[0].scrollTop = containers[0].scrollHeight;
      }
    });

    await page.waitForTimeout(1200);
  }

  await extractVisibleComments();

  const allComments = Array.from(commentsMap.values());
  const normalizedTag = TARGET_HASHTAG.toLowerCase().trim();
  const matching = allComments.filter(c => c.text.toLowerCase().includes(normalizedTag));
  const uniqueUsers = new Set(matching.map(c => c.author));

  const scout = allComments.filter(c => c.text.toLowerCase().includes('#scoutistheboss'));
  const qazi = allComments.filter(c => c.text.toLowerCase().includes('#qaziistheboss'));

  console.log(`\n======================= RESULT =======================`);
  console.log(`📊 Total Comments Scraped         : ${allComments.length}`);
  console.log(`🎯 Comments with ${TARGET_HASHTAG}  : ${matching.length}`);
  console.log(`👥 Unique Users with target tag   : ${uniqueUsers.size}`);
  console.log(`------------------------------------------------------`);
  console.log(`🥊 Head-to-Head:`);
  console.log(`   🟢 #ScoutIsTheBoss : ${scout.length} comments`);
  console.log(`   🟣 #QaziIsTheBoss  : ${qazi.length} comments`);
  console.log(`======================================================\n`);

  expect(allComments.length).toBeGreaterThanOrEqual(0);
});
