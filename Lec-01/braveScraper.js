// @ts-check
const { chromium } = require('@playwright/test');
const path = require('path');
const fs = require('fs');

/**
 * CONFIGURATION:
 */
const POST_URL = 'https://www.instagram.com/p/Df4AJ9eqjlE/';
const TARGET_HASHTAG = '#ScoutIsTheBoss'; // Target hashtag to count
const MAX_SCROLLS = 500; // Maximum scroll attempts
const SCROLL_DELAY_MS = 1500; // Pause between scrolls (safe for Instagram rate limits)

const BRAVE_EXE_PATH = 'C:\\Program Files\\BraveSoftware\\Brave-Browser\\Application\\brave.exe';
const BRAVE_USER_DATA = path.join(process.env.LOCALAPPDATA || '', 'BraveSoftware', 'Brave-Browser', 'User Data');

(async () => {
  console.log(`\n==================================================================`);
  console.log(`🚀 Instagram Deep Comment Scraper (Turbo & Memory-Safe)`);
  console.log(`📌 Post URL         : ${POST_URL}`);
  console.log(`🔍 Target Hashtag   : ${TARGET_HASHTAG}`);
  console.log(`📜 Target Scrolls   : ${MAX_SCROLLS}`);
  console.log(`💡 Tip: Aap kisi bhi waqt [Ctrl + C] daba sakte hain, final stats print ho jayenge!`);
  console.log(`==================================================================\n`);

  let context;
  try {
    context = await chromium.launchPersistentContext(BRAVE_USER_DATA, {
      executablePath: BRAVE_EXE_PATH,
      headless: true,
      args: [
        '--profile-directory=Default',
        '--disable-blink-features=AutomationControlled'
      ]
    });
    console.log('✅ Logged-in Brave profile loaded successfully!\n');
  } catch (err) {
    console.error('❌ Error: Brave browser open hai.');
    console.error('👉 Kripya Brave ko close karein aur fir script run karein.\n');
    process.exit(1);
  }

  const page = context.pages().length > 0 ? context.pages()[0] : await context.newPage();

  console.log('🌐 Opening Instagram post...');
  await page.goto(POST_URL, { waitUntil: 'domcontentloaded', timeout: 45000 });
  await page.waitForTimeout(3500);

  // Close initial popup if visible
  const closeBtn = page.locator('div[role="dialog"] svg[aria-label="Close"], svg[aria-label="Close"]');
  if (await closeBtn.count() > 0) {
    await closeBtn.first().click().catch(() => {});
    await page.waitForTimeout(1000);
  }

  const commentsMap = new Map(); // commentId -> commentObject
  let isStopping = false;

  // Function to print results and save data
  function printFinalReport() {
    const allComments = Array.from(commentsMap.values());
    const normalizedTarget = TARGET_HASHTAG.toLowerCase().trim();

    const targetMatches = allComments.filter(c => c.text.toLowerCase().includes(normalizedTarget));
    const uniqueTargetUsers = new Set(targetMatches.map(c => c.author));

    const scoutComments = allComments.filter(c => c.text.toLowerCase().includes('#scoutistheboss'));
    const qaziComments = allComments.filter(c => c.text.toLowerCase().includes('#qaziistheboss'));
    const uniqueScoutUsers = new Set(scoutComments.map(c => c.author));
    const uniqueQaziUsers = new Set(qaziComments.map(c => c.author));

    console.log(`\n\n============================ FINAL STATS ============================`);
    console.log(`📊 Total Comments Scraped         : ${allComments.length}`);
    console.log(`🎯 Target Hashtag (${TARGET_HASHTAG})      : ${targetMatches.length} comments (${((targetMatches.length / allComments.length) * 100 || 0).toFixed(1)}%)`);
    console.log(`👥 Unique Users for ${TARGET_HASHTAG}   : ${uniqueTargetUsers.size}`);
    console.log(`---------------------------------------------------------------------`);
    console.log(`🥊 HEAD-TO-HEAD BATTLE:`);
    console.log(`   🟢 #ScoutIsTheBoss : ${scoutComments.length} comments (${uniqueScoutUsers.size} unique users)`);
    console.log(`   🟣 #QaziIsTheBoss  : ${qaziComments.length} comments (${uniqueQaziUsers.size} unique users)`);
    console.log(`=====================================================================\n`);

    if (targetMatches.length > 0) {
      console.log(`--- [Sample Comments for ${TARGET_HASHTAG}] ---`);
      targetMatches.slice(0, 10).forEach((c, idx) => {
        console.log(`${idx + 1}. @${c.author} (${c.time}): ${c.text.replace(/\n/g, ' ')}`);
      });
      console.log(`-------------------------------------------------\n`);
    }

    // Save comments to a JSON file
    try {
      const outputPath = path.join(__dirname, 'scraped_comments.json');
      fs.writeFileSync(outputPath, JSON.stringify(allComments, null, 2));
      console.log(`📁 Saare ${allComments.length} comments save kar diye gaye hain: scraped_comments.json\n`);
    } catch (e) {}
  }

  // Graceful exit on Ctrl+C (SIGINT)
  process.on('SIGINT', async () => {
    if (isStopping) return;
    isStopping = true;
    console.log('\n\n🛑 User interrupted (Ctrl + C). Generating report for collected comments...');
    printFinalReport();
    try { await context.close(); } catch (e) {}
    process.exit(0);
  });

  /**
   * OPTIMIZED EXTRACTION:
   * Only inspects the last 35 newly added comments, NOT all thousands of comments!
   * This prevents browser thread freezing and memory OOM!
   */
  async function extractRecentComments() {
    try {
      const items = await page.evaluate(() => {
        const results = [];
        const allLinks = Array.from(document.querySelectorAll('a[href*="/c/"]'));
        
        // Fast slice: Only process the latest 35 comments at the bottom
        const recentLinks = allLinks.length > 35 ? allLinks.slice(-35) : allLinks;

        recentLinks.forEach(link => {
          const href = link.getAttribute('href') || '';
          const match = href.match(/\/c\/(\d+)\//);
          const commentId = match ? match[1] : href;

          let curr = link;
          let bestRow = null;
          for (let i = 0; i < 7; i++) {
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
    } catch (err) {
      // Evaluate timeout or error fallback
    }
  }

  console.log('🔄 Infinite scrolling & extracting live comments...');
  let lastCount = 0;
  let stuckCounter = 0;

  for (let scroll = 1; scroll <= MAX_SCROLLS; scroll++) {
    if (isStopping) break;

    await extractRecentComments();

    // Scroll the comment container
    const scrollResult = await page.evaluate(() => {
      const containers = Array.from(document.querySelectorAll('div')).filter(el => {
        const s = window.getComputedStyle(el);
        return (s.overflowY === 'auto' || s.overflowY === 'scroll') && el.scrollHeight > el.clientHeight && el.clientHeight > 100;
      });

      if (containers.length > 0) {
        const c = containers[0];
        c.scrollTop = c.scrollHeight;
        return { height: c.scrollHeight, top: c.scrollTop };
      }
      return null;
    }).catch(() => null);

    process.stdout.write(`Scroll [${scroll}/${MAX_SCROLLS}] | Unique Comments: ${commentsMap.size}\r`);

    // Check if new comments stopped loading (rate limit / bottom reached)
    if (commentsMap.size === lastCount) {
      stuckCounter++;
      if (stuckCounter >= 8) {
        console.log(`\n\n⚠️ Instagram cooldown reached or no more comments loaded (after ${stuckCounter} attempts).`);
        console.log(`Safely wrapping up with ${commentsMap.size} comments...`);
        break;
      }
    } else {
      stuckCounter = 0;
      lastCount = commentsMap.size;
    }

    await page.waitForTimeout(SCROLL_DELAY_MS);
  }

  printFinalReport();
  await context.close().catch(() => {});
})();
