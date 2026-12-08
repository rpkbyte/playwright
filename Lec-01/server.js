// @ts-check
const http = require('http');
const fs = require('fs');
const path = require('path');
const { chromium } = require('@playwright/test');

const PORT = 3000;
const BRAVE_EXE_PATH = 'C:\\Program Files\\BraveSoftware\\Brave-Browser\\Application\\brave.exe';
const BRAVE_USER_DATA = path.join(process.env.LOCALAPPDATA || '', 'BraveSoftware', 'Brave-Browser', 'User Data');

// Global Scraper State
let isRunning = false;
let stopRequested = false;
let currentContext = null;
const commentsMap = new Map(); // commentId -> commentObj
const sseClients = new Set();

let scraperConfig = {
  postUrl: 'https://www.instagram.com/p/Df4AJ9eqjlE/',
  tag1: '#ScoutIsTheBoss',
  tag2: '#QaziIsTheBoss',
  maxScrolls: 200
};

// Broadcast SSE event to all connected web clients
function broadcast(data) {
  const payload = `data: ${JSON.stringify(data)}\n\n`;
  for (const client of sseClients) {
    try {
      client.write(payload);
    } catch (e) {
      sseClients.delete(client);
    }
  }
}

function broadcastStatus(status, message) {
  broadcast({ type: 'status', status, message });
}

// Compute stats
function getComputedStats() {
  const all = Array.from(commentsMap.values());
  const tag1Norm = scraperConfig.tag1.toLowerCase().trim();
  const tag2Norm = scraperConfig.tag2.toLowerCase().trim();

  const tag1Matches = all.filter(c => c.text.toLowerCase().includes(tag1Norm));
  const tag2Matches = all.filter(c => c.text.toLowerCase().includes(tag2Norm));

  const tag1Users = new Set(tag1Matches.map(c => c.author)).size;
  const tag2Users = new Set(tag2Matches.map(c => c.author)).size;
  const totalUniqueUsers = new Set(all.map(c => c.author)).size;

  return {
    totalScraped: all.length,
    totalUniqueUsers,
    tag1: scraperConfig.tag1,
    tag1Count: tag1Matches.length,
    tag1Users,
    tag2: scraperConfig.tag2,
    tag2Count: tag2Matches.length,
    tag2Users
  };
}

// Scraper Loop
async function runScraper(config) {
  if (isRunning) return;
  isRunning = true;
  stopRequested = false;
  commentsMap.clear();
  scraperConfig = config;

  broadcastStatus('running', 'Launching Brave profile in background...');

  try {
    currentContext = await chromium.launchPersistentContext(BRAVE_USER_DATA, {
      executablePath: BRAVE_EXE_PATH,
      headless: true,
      args: [
        '--profile-directory=Default',
        '--disable-blink-features=AutomationControlled'
      ]
    });

    const page = currentContext.pages().length > 0 ? currentContext.pages()[0] : await currentContext.newPage();

    broadcastStatus('running', 'Opening Instagram post...');
    await page.goto(config.postUrl, { waitUntil: 'domcontentloaded', timeout: 45000 });
    await page.waitForTimeout(3000);

    // Dismiss initial popup
    const closeBtn = page.locator('div[role="dialog"] svg[aria-label="Close"], svg[aria-label="Close"]');
    if (await closeBtn.count() > 0) {
      await closeBtn.first().click().catch(() => {});
      await page.waitForTimeout(1000);
    }

    broadcastStatus('running', 'Infinite scrolling & capturing comments...');
    let lastCount = 0;
    let stuckCounter = 0;

    for (let scroll = 1; scroll <= config.maxScrolls; scroll++) {
      if (stopRequested) {
        broadcastStatus('stopped', 'Scraping stopped by user.');
        break;
      }

      // Fast extraction: only process the newly added ~35 comments at bottom
      const newlyFound = await page.evaluate(() => {
        const batch = [];
        const allLinks = Array.from(document.querySelectorAll('a[href*="/c/"]'));
        const recent = allLinks.length > 35 ? allLinks.slice(-35) : allLinks;

        recent.forEach(link => {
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

            batch.push({
              commentId,
              author,
              time,
              text: cleanText || bestRow.innerText
            });
          }
        });
        return batch;
      }).catch(() => []);

      const newlyAddedComments = [];
      for (const c of newlyFound) {
        if (!commentsMap.has(c.commentId)) {
          commentsMap.set(c.commentId, c);
          newlyAddedComments.push(c);
        }
      }

      // Broadcast real-time update to UI
      broadcast({
        type: 'update',
        stats: getComputedStats(),
        newComments: newlyAddedComments,
        currentScroll: scroll,
        maxScrolls: config.maxScrolls
      });

      // Scroll the comments container
      await page.evaluate(() => {
        const containers = Array.from(document.querySelectorAll('div')).filter(el => {
          const s = window.getComputedStyle(el);
          return (s.overflowY === 'auto' || s.overflowY === 'scroll') && el.scrollHeight > el.clientHeight && el.clientHeight > 100;
        });

        if (containers.length > 0) {
          containers[0].scrollTop = containers[0].scrollHeight;
        }
      }).catch(() => {});

      // Cooldown / Rate Limit check
      if (commentsMap.size === lastCount) {
        stuckCounter++;
        if (stuckCounter >= 8) {
          broadcastStatus('idle', `Instagram cooldown reached. Captured ${commentsMap.size} comments.`);
          break;
        }
      } else {
        stuckCounter = 0;
        lastCount = commentsMap.size;
      }

      await page.waitForTimeout(1400);
    }

    if (!stopRequested) {
      broadcastStatus('idle', `Completed! Total ${commentsMap.size} comments analyzed.`);
    }

  } catch (err) {
    console.error('Scraper Error:', err.message);
    let userMsg = err.message;
    if (err.message.includes('ProcessSingleton') || err.message.includes('EBUSY')) {
      userMsg = 'Brave browser open hai! Kripya Brave ko close karke dobara "Start" dabayein.';
    }
    broadcastStatus('error', `Error: ${userMsg}`);
  } finally {
    if (currentContext) {
      await currentContext.close().catch(() => {});
      currentContext = null;
    }
    isRunning = false;
  }
}

// HTTP Server
const server = http.createServer((req, res) => {
  const parsedUrl = new URL(req.url || '/', `http://${req.headers.host}`);
  const pathname = parsedUrl.pathname;

  // Serve Frontend UI
  if (pathname === '/' || pathname === '/index.html') {
    const htmlPath = path.join(__dirname, 'public', 'index.html');
    fs.readFile(htmlPath, (err, data) => {
      if (err) {
        res.writeHead(500, { 'Content-Type': 'text/plain' });
        return res.end('Error loading dashboard');
      }
      res.writeHead(200, { 'Content-Type': 'text/html' });
      res.end(data);
    });
    return;
  }

  // Server-Sent Events (SSE) Stream
  if (pathname === '/api/events') {
    res.writeHead(200, {
      'Content-Type': 'text/event-stream',
      'Cache-Control': 'no-cache',
      'Connection': 'keep-alive',
      'Access-Control-Allow-Origin': '*'
    });

    sseClients.add(res);

    // Send immediate initial state
    res.write(`data: ${JSON.stringify({
      type: 'status',
      status: isRunning ? 'running' : 'idle',
      message: isRunning ? 'Scraping in progress...' : 'Ready.'
    })}\n\n`);

    if (commentsMap.size > 0) {
      res.write(`data: ${JSON.stringify({
        type: 'update',
        stats: getComputedStats(),
        newComments: Array.from(commentsMap.values()).slice(-20),
        currentScroll: 0,
        maxScrolls: scraperConfig.maxScrolls
      })}\n\n`);
    }

    req.on('close', () => {
      sseClients.delete(res);
    });
    return;
  }

  // API: Start Scraper
  if (pathname === '/api/start' && req.method === 'POST') {
    let body = '';
    req.on('data', chunk => body += chunk);
    req.on('end', () => {
      try {
        const config = JSON.parse(body || '{}');
        if (isRunning) {
          res.writeHead(400, { 'Content-Type': 'application/json' });
          return res.end(JSON.stringify({ success: false, error: 'Scraper already running' }));
        }

        // Run scraper asynchronously
        runScraper({
          postUrl: config.postUrl || scraperConfig.postUrl,
          tag1: config.tag1 || '#ScoutIsTheBoss',
          tag2: config.tag2 || '#QaziIsTheBoss',
          maxScrolls: parseInt(config.maxScrolls, 10) || 200
        });

        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ success: true }));
      } catch (e) {
        res.writeHead(500, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ success: false, error: e.message }));
      }
    });
    return;
  }

  // API: Stop Scraper
  if (pathname === '/api/stop' && req.method === 'POST') {
    stopRequested = true;
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ success: true }));
    return;
  }

  // API: Export JSON
  if (pathname === '/api/export' && req.method === 'GET') {
    const data = JSON.stringify(Array.from(commentsMap.values()), null, 2);
    res.writeHead(200, {
      'Content-Type': 'application/json',
      'Content-Disposition': 'attachment; filename="scraped_comments.json"'
    });
    res.end(data);
    return;
  }

  // 404
  res.writeHead(404, { 'Content-Type': 'text/plain' });
  res.end('Not Found');
});

server.listen(PORT, () => {
  console.log(`\n======================================================`);
  console.log(`🚀 Instagram Live Comment Battle Dashboard Ready!`);
  console.log(`👉 Open in browser: http://localhost:${PORT}`);
  console.log(`======================================================\n`);
});
