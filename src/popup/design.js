// Popup copy and presentation order. These labels never replace stored option values.
const field = (label, help, unit) => ({ label, help, unit });
const select = (label, ...choices) => ({ label, choices });
const sites = (label, help) => ({ label, help, site: true });

function group(name, fields, advanced = false) {
  return Object.fromEntries(Object.entries(fields).map(([key, meta]) => [
    key, { group: name, advanced, ...(typeof meta === 'string' ? field(meta) : meta) },
  ]));
}

function languageChoices(values) {
  const names = new Intl.DisplayNames(['en'], { type: 'language' });
  const browserLocale = globalThis.navigator?.language ?? 'en';
  return values.map((value) => value === 'browser'
    ? `Browser language (${names.of(browserLocale)})`
    : names.of(value));
}

const designs = {
  adblock: {
    accent: ['#0B5CAD', '#8AB8F0'],
    scope: 'On all sites',
    options: {
      ...group('Block', { ads: 'Ads', trackers: 'Trackers', badware: 'Malware and scam sites' }),
      ...group('Clean up', { cosmetic: 'Hide leftover ad boxes', params: 'Strip tracking parameters from addresses', popups: 'Close ad pop-ups' }),
      ...group('Advanced', {
        popupPairs: field('Allow pop-ups between sites', 'One pair per line, for example portal.example > login.example. Up to 500. Network rules still apply.'),
        scriptlets: 'Neutralize ad scripts on sites that need it',
        gpc: field('Send Global Privacy Control', 'Can make pages a little slower.'),
        blockEmbedded: field('Block third-party requests to these sites', 'Direct visits still work. One domain per line; includes subdomains. Up to 500.'),
        quietSites: field('Block scripts, frames and pings from third parties on these sites', 'One domain per line; includes subdomains. Up to 500.'),
      }, true),
    },
  },
  bionic: {
    accent: ['#5B2FC9', '#B9A2FF'],
    scope: 'On selected sites or when you turn it on for a page',
    commands: { page: 'This page', site: 'Always on this site' },
    options: {
      ...group('Reading', {
        strength: field('Bold part of each word', '20% to 70%.', '%'),
        minimum: field('Shortest word to bold', '1 to 12 letters.', 'letters'),
        weight: select('Boldness', 'Light', 'Medium', 'Heavy'),
      }),
      ...group('Sites', {
        everywhere: 'Always on for every site',
        sites: sites('Always on for these sites', 'Add a domain to apply bold reading there.'),
      }),
      ...group('Advanced', {
        interval: field('Bold every', 'Choose 1 to bold every eligible word (1 to 6).', 'words'),
        anchors: field('Emphasize words of 8 or more letters', 'Adds 15 percentage points to eligible words.'),
      }, true),
    },
  },
  'chatgpt-search': {
    accent: ['#0B7468', '#5FD3C3'],
    description: 'Ask ChatGPT from the address bar.',
    scope: 'In the address bar',
    options: { custom: field('Instruction for /custom', 'Sent with your question. Leave empty to turn off.') },
  },
  consent: {
    accent: ['#8F4A12', '#F0B27A'],
    description: 'Declines optional cookies on supported banners. Never accepts on your behalf.',
    scope: 'On all sites',
    options: { preview: field('Preview only', 'Flag likely banners without clicking them.') },
  },
  dark: {
    accent: ['#5140C2', '#B3A8FF'],
    scope: 'On the sites selected below',
    options: {
      scope: select('Darken', 'Only sites I choose', 'All sites'),
      sites: sites('Sites to darken'),
      followSystem: field('Only when the system is dark'),
      brightness: field('Brightness', '50% to 150%.', '%'),
      contrast: field('Contrast', '50% to 150%.', '%'),
      warmth: field('Warmth', '0% to 100%.', '%'),
      palette: select('Color style', 'Standard', 'Quiet backgrounds', 'Grayscale'),
    },
  },
  focus: {
    accent: ['#9A1FA8', '#EE9BF5'],
    scope: 'On blocked sites and selected feeds',
    options: {
      ...group('Limits', {
        sites: sites('Blocked sites', 'Add a site to block it using the mode below.'),
        mode: select('When to block', 'Always', 'On a schedule', 'After a daily limit'),
        allowance: field('Time allowed per day', '0 to 1,440 minutes.', 'min'),
        strict: 'Wait 10 minutes before loosening limits',
      }),
      ...group('Hide feeds', {
        hideFacebook: 'Facebook', hideX: 'X', hideInstagram: 'Instagram',
        hideLinkedIn: 'LinkedIn', hideReddit: 'Reddit', hideTikTok: 'TikTok',
      }),
      schedule: {group:'Limits', label:'Edit schedule as text',help:'Use one entry per line, for example mon-fri 09:00-17:00.'},
    },
  },
  github: {
    accent: ['#43588F', '#A9BBE8'],
    scope: 'On GitHub',
    commands: { token: 'Manage API token' },
    options: {
      ...group('Pull requests', {
        jumpFailed: field('Jump to the first failed check or job', 'Shortcut: G then F.'),
        jumpUnresolved: field('Jump to the next unresolved thread', 'Shortcut: G then U.'),
        prFilters: field('Pull request filter links', 'Find your pull requests, review requests, ready work and failures.'),
        expandHidden: field('Expand all hidden comments', 'Shortcut: G then E.'),
        prCiIcon: 'Show check status in the tab icon',
        reactionAvatars: 'Show who reacted',
        cleanMerge: 'Trim the merge message to co-authors',
        commentsOnly: field('Show only comments in the conversation', 'Shortcut: G then H.'),
        closeEventLink: 'Link the closed badge to the closing event',
        quickCommentEdit: 'Show an edit button on your comments',
        quickMention: 'Show a mention button on comments',
        hideInactiveDeployments: 'Hide superseded deployments',
        titleLimit: 'Warn when a commit title exceeds 72 characters',
      }),
      ...group('Hide clutter', {
        hidePromos: 'Promotions and sign-up banners', hideCopilot: 'Copilot buttons and upsells',
        hideFeedClutter: 'Dashboard explore, trending and changelog', hideDiffSigns: 'Plus and minus signs in diffs',
        hideEmptySidebar: 'Empty pull request and issue sidebar sections', hideReactionNoise: '“+1” and “bump” comments',
      }),
      ...group('Layout', {
        wideLayout: 'Use the full window width', tabSize: select('Tab width in code', 'GitHub default', '2 spaces', '4 spaces', '8 spaces'),
        stickySidebar: 'Keep the pull request sidebar in view', stickyListToolbar: 'Keep list filters in view',
        tallChecks: 'Show all checks without scrolling', limitTallBlocks: 'Limit tall code blocks and quotes',
        autoResize: 'Grow comment boxes as you type', monoCommit: 'Use monospace in commit messages',
      }),
    },
  },
  'gmail-privacy': {
    accent: ['#1263BE', '#8CC0FA'],
    scope: 'In Gmail on the web',
    options: { mark: field('Show counts by service', 'Appears inside each message.') },
  },
  hn: {
    accent: ['#8A4B00', '#FFC24D'],
    scope: 'On Hacker News',
    options: {
      ...group('Threads', {
        highlight: 'Mark comments new since your last visit', progress: 'Show reading progress',
        follow: field('Followed users', 'Enter one username per line.'), marks: 'Mark the original poster and followed users',
        reply: 'Reply and edit without leaving the page', lines: 'Click a thread line to collapse comments',
        remember: 'Remember collapsed comments', fade: 'Fade downvoted comments', cards: 'Show a user card on hover',
        tools: 'Sort and filter stories and comments', copy: 'Show a Copy button on code blocks',
      }),
      ...group('Reading', {
        theme: select('Theme', 'Match system', 'Light', 'Dark'),
        font: select('Font', 'Sans serif', 'Serif'),
        size: select('Text size', 'Medium', 'Small', 'Large'),
        width: select('Page width', 'Medium', 'Narrow', 'Wide'),
        restyle: 'Use the modern layout', sticky: 'Keep the header in view', dimVisited: 'Dim visited links',
        exact: 'Show exact local times',
      }),
      ...group('Lists and shortcuts', {
        keys: field('Keyboard shortcuts', 'Press ? on Hacker News for the list.'), compact: 'Use compact story lists',
        hideRead: 'Hide stories you have opened', save: field('Save stories for later', 'Stored in this browser.'),
        both: 'Open stories and comments together', preview: 'Preview stories', datePicker: 'Show a date picker on past pages',
        newTab: 'Open story links in a new tab',
      }),
    },
  },
  'hover-zoom': {
    accent: ['#0F6C94', '#6FD0F2'],
    scope: 'On all sites',
    options: {
      delay: field('Show after', '0 to 3,000 ms.', 'ms'),
      holdKey: select('Hold a key', 'None', 'Shift', 'Alt', 'Ctrl'),
      caption: field('Show caption'),
      detail: field('Enable inspect keys'),
      ...group('Advanced', {
        maxZoom: field('Maximum enlargement', '1× uses the original pixels. Choose 1× to 8×.', '×'),
        minGain: field('Skip images less than', 'Require a full-size image 1× to 10× as large as its preview.', '× larger'),
      }, true),
    },
  },
  json: {
    accent: ['#4A6B00', '#B5D94C'],
    scope: 'On raw JSON pages',
    options: { openDepth: field('Open levels at start', '2 shows the first two levels. Choose 0 to 20.') },
  },
  lookup: {
    accent: ['#8A2F5F', '#EBA0C6'],
    scope: 'On all sites',
    commands: { selection: 'Look up selection', page: 'Translate page with Google' },
    options: {
      target: field('Translate into'),
      dblclick: field('Double-click to define', 'Sends the word to dictionaryapi.dev.'),
    },
  },
  'low-key': {
    accent: ['#2F7257', '#8AD0B2'],
    description: 'Makes chosen sites less noticeable on screen. Changes appearance only. This is not private browsing.',
    scope: 'On chosen sites',
    commands: { toggle: 'Low-key on this site' },
    options: {
      images: select('Images', 'Hide until hover', 'Shrink', 'Keep hidden', 'Leave unchanged'),
      title: field('Replacement tab title'),
      sites: sites('Low-key sites'),
    },
  },
  neetcode: {
    accent: ['#3F3FD1', '#AEB4FF'],
    scope: 'On NeetCode',
    commands: { dashboard: 'Open review queue' },
    options: {
      ...group('Review schedule', {
        log: 'Log solves and schedule reviews', marks: 'Mark due and solved problems',
        retention: field('Target recall', 'Higher means more reviews. Choose 75% to 97%.', '%'),
        maxInterval: field('Longest wait', '7 to 365 days.', 'days'),
      }),
      ...group('Spoiler-free focus', {
        hideTopics: 'Hide topics and company tags', hideHints: 'Hide the site’s hints and NeetBot',
        hideSolutionTab: 'Hide Solution and Discuss tabs until solved', hideDifficulty: 'Hide difficulty and acceptance rate',
      }),
      ...group('Hints', {
        ai: field('AI hints and code review', 'When you ask for AI help, problem details and any included code, question or test results go to DeepSeek V4.1 Flash through OpenRouter. Uses your key and may incur charges.'),
        dailyCap: field('Daily spending limit', 'Choose 0 for no limit. Maximum 100 US dollars.', 'USD'),
        cost: 'Show the cost of each answer',
      }),
      ...group('Page cleanup', {
        hidePromos: 'Hide sale banners, course cards, ads and Pro buttons', compactList: 'Use compact problem lists',
        contrast: 'Increase light theme contrast', tidy: 'Reduce empty space in problem text', theme: 'Use a muted color theme',
      }),
    },
  },
  'open-access': {
    accent: ['#2456A8', '#9CC2FA'],
    description: 'Find a free, legal copy of a paper with Unpaywall.',
    scope: 'On supported paper pages',
    options: {
      email: field('Email address', 'Sent to Unpaywall with the paper’s DOI.'),
      showMiss: field('Show status when no copy is found', 'Keeps DOI tools available when Unpaywall finds no free copy.'),
    },
  },
  prices: {
    accent: ['#0F7040', '#6FD7A0'],
    scope: 'On Amazon product pages',
    options: { range: field('Price history period') },
  },
  reader: {
    accent: ['#9A4526', '#F2AE90'],
    scope: 'Ready when you ask',
    commands: { open: 'Open reader view' },
    options: {
      theme: select('Theme', 'Match system', 'Light', 'Sepia', 'Dark'),
      font: select('Typeface', 'Serif', 'Sans serif'),
      fontSize: field('Font size', '12 to 32 px.', 'px'),
      width: field('Line width', '40 to 120 characters.', 'characters'),
      lineHeight: field('Line height', '1.2 to 2.4 times the font size.', '×'),
      bold: field('Bold word starts'),
      strength: field('Bold strength', '20% to 70% of each word.', '%'),
    },
  },
  reddit: {
    accent: ['#B03A0C', '#FFA680'],
    scope: 'On Reddit',
    options: {
      ...group('Media and scrolling', {
        expandos: 'Show images, galleries and video inline', endless: 'Endless scroll',
        oldRedirect: field('Always use old Reddit', 'Reddit may ask you to sign in again.'),
      }),
      ...group('Keyboard', { keys: 'Post shortcuts', commentKeys: 'Comment shortcuts' }),
      ...group('User tags', { tagging: 'Show a Tag button beside author names', tags: 'User tags' }),
      ...group('Filters', {
        hidePromoted: 'Hide promoted posts', subreddits: 'Hide subreddits',
        authors: field('Hide posts by author', 'Enter a name or u/name. Does not apply on profile pages.'),
        keywords: 'Hide titles containing', domains: 'Hide link domains',
      }),
    },
  },
  'skip-silence': {
    accent: ['#0B7562', '#5BD6BB'],
    scope: 'In this tab',
    commands: { toggle: 'Start in this tab' },
    options: {
      recap: field('Show estimated time saved', 'Estimates apply to this session and appear when you stop.'),
      ...group('Advanced', {
        threshold: field('Silence level', 'Treat sounds below this level as silence. Choose −80 to −10 dB.', 'dB'),
        minSilence: field('Shortest pause', '50 to 3,000 ms.', 'ms'),
        speed: field('Speed in pauses', '1.25× to 8× your normal playback speed.', '× your speed'),
        marginBefore: field('Keep before speech', '0 to 300 ms. Adds an audio delay.', 'ms'),
        marginAfter: field('Keep after speech', '0 to 1,000 ms.', 'ms'),
        clickTolerance: field('Ignore brief clicks', 'Tolerance before speeding up, up to 20 ms total per pause. Choose 0 to turn it off.', 'ms'),
      }, true),
    },
  },
  tabs: {
    accent: ['#2B50CF', '#A5BBFF'],
    scope: 'In this window',
    commands: { save: 'Save and close tabs', open: 'Open saved tabs', discard: 'Unload inactive tabs' },
    options: { keepRestored: field('Keep tabs in the list after restoring') },
  },
  x: {
    accent: ['#B81D50', '#FF9DBB'],
    scope: 'On X',
    options: {
      ...group('Home feed', { following: field('Start on Following', 'Open Following instead of For you.') }),
      ...group('Hide from posts', {
        ads: 'Ads', counts: 'Reply, repost, like and view counts', reposts: 'Reposts',
        quotes: 'Quote posts', verifiedReplies: 'Replies from verified accounts',
        selfQuoteReplies: 'Replies from people quoting their own posts',
      }),
      ...group('Hide from the page', {
        side: select('Right sidebar', 'Show search only', 'Hide sidebar', 'Leave unchanged'),
        suggestions: '“Who to follow” and “Discover more”', grok: 'Grok buttons', upsells: 'Premium, Money and Jobs prompts',
      }),
      ...group('Filters', {
        words: 'Hide posts containing',
        wordGroups: field('Hide posts containing every term in a group', 'One group per line, for example ticket sale & concert. Terms can appear in any order.'),
        wordExceptions: field('Skip word filters when these phrases appear', 'Enter one phrase per line.'),
      }),
      ...group('Links', { direct: 'Open links directly, without t.co', cleanCopy: 'Remove tracking from copied post links' }, true),
    },
  },
};

export function design(m) {
  const spec = designs[m.id];
  if (!spec) return;
  const options = { ...spec.options };
  const order = Object.keys(options);
  const index = new Map(order.map((key, i) => [key, i]));
  m.options.sort((a, b) => (index.get(a.key) ?? order.length) - (index.get(b.key) ?? order.length));
  for (const option of m.options) {
    const { key, label, choices } = option;
    if (!options[key] && ['github', 'neetcode'].includes(m.id)) {
      const [prefix, rest] = label.split(/:\s+(.+)/);
      options[key] = {
        label: rest ? rest[0].toUpperCase() + rest.slice(1) : label,
        group: rest ? prefix : 'Advanced',
        advanced: true,
      };
    }
    if (m.id === 'lookup' && key === 'target') {
      options[key] = { ...options[key], choices: languageChoices(choices) };
    }
  }
  return { ...spec, description: spec.description ?? m.description, commands: spec.commands ?? {}, options };
}
