(function (root) {
  'use strict';

  // Shared, DOM-free rules for the first Coffer localdev slice.
  const ZERO_DECIMAL = new Set(['JPY', 'IDR']);
  const digitsFor = currency => ZERO_DECIMAL.has(currency) ? 0 : 2;
  function money(n, currency = 'CNY') {
    const code = /^[A-Z]{3}$/.test(currency) ? currency : 'CNY';
    const digits = digitsFor(code);
    const value = new Intl.NumberFormat('en-US', {
      minimumFractionDigits: digits, maximumFractionDigits: digits,
    }).format(Number(n) || 0);
    return `${code} ${value}`;
  }
  function amountDigits(currency) { return digitsFor(currency); }
  function keypad(raw, key, currency = 'CNY') {
    let next = String(raw ?? '');
    if (key === 'del') return next.slice(0, -1);
    if (key === '.') {
      if (digitsFor(currency) === 0) return next;
      return next.includes('.') ? next : (next || '0') + '.';
    }
    if (!/^\d$/.test(key)) return next;
    const decimal = next.split('.')[1];
    if (decimal !== undefined && decimal.length >= digitsFor(currency)) return next;
    if (next.replace('.', '').length >= 9) return next;
    return next === '0' ? key : next + key;
  }
  function displayAmount(raw) {
    const parts = String(raw || '0').split('.');
    return Number(parts[0] || '0').toLocaleString('en-US') + (parts.length > 1 ? '.' + parts[1] : '');
  }
  function validateAmount(raw, currency = 'CNY') {
    const text = String(raw ?? '');
    if (!/^\d+(?:\.\d*)?$/.test(text)) return '请输入有效金额。';
    if (digitsFor(currency) === 0 && text.includes('.')) return `${currency} 不使用小数，请输入整数金额。`;
    if ((text.split('.')[1] || '').length > digitsFor(currency)) return `${currency} 最多 ${digitsFor(currency)} 位小数。`;
    const value = Number(text);
    if (!Number.isFinite(value) || value <= 0 || value > 1e12) return '请输入大于零且不超过 1 万亿的金额。';
    return '';
  }

  // 分类图标与 hz/bundle.css 中的 Lucide 素材对应。
  const CATEGORY_ICONS = [
    // 新 15 分类（与 Coffer 原版 Categories.dc.html 图标语义对齐）
    ['餐饮','utensils'],['购物','shopping-bag'],['交通出行','car'],['居家账单','zap'],
    ['娱乐休闲','ticket'],['医疗个护','heart-pulse'],['人情往来','gift'],['教育学习','graduation-cap'],
    ['宠物','paw-print'],['其他支出','receipt-text'],['工资劳务','banknote'],['投资租金','trending-up'],
    ['礼金补助','hand-coins'],['二手转卖','store'],['其他收入','wallet'],
    // 旧两级分类关键词（旧账本交易仍显示对应图标）
    ['食品','utensils'],['饮料','coffee'],['水果零食','sparkles'],['餐饮美食','utensils'],
    ['衣服','shirt'],['饰品','tag'],['化妆品','sparkles'],['美容美发','sparkles'],
    ['家居用品','house'],['电子产品','smartphone'],['维修保养','gauge'],
    ['公共交通','bus'],['打车租车','car'],['私家车费用','fuel'],['火车票','train-front'],['机票','plane'],
    ['电话费','phone'],['上网费','wifi'],['快递费','send'],
    ['运动健身','dumbbell'],['聚会支出','party-popper'],['电影演出','ticket'],['玩具游戏','target'],
    ['书报杂志','book-open'],['培训课程','graduation-cap'],['AI工具','sparkles'],
    ['礼物','gift'],['捐赠','heart-handshake'],
    ['检查治疗','heart-pulse'],['药品','droplets'],['医疗','heart-pulse'],
    ['利息收入','percent'],['投资收入','trending-up'],['租金收入','house'],['工资收入','banknote'],['奖金收入','coins'],
    ['信用卡还款','credit-card'],['银行转账','landmark'],['存款取款','landmark'],['其他转账','arrow-left-right'],
    ['还款','credit-card'],['借入','download'],['借出','send'],['报销','undo-2'],['收债','hand-coins'],['垫付支出','send'],
    ['住房','house'],['水电煤','droplets'],['旅行','plane'],
    // 分类管理原有的简写与自定义名称，在更具体的分类之后匹配。
    ['超市','shopping-cart'],['饮品','coffee'],['咖啡','coffee'],['交通','car'],['出租','car'],
    ['加油','fuel'],['停车','car'],['居住','house'],['房','house'],['水电','plug'],['通讯','phone'],
    ['药','heart-pulse'],['教育','graduation-cap'],['运动','dumbbell'],['娱乐','ticket'],['电影','ticket'],
    ['工资','banknote'],['理财','chart-pie'],['转账','arrow-left-right'],
  ];
  const FALLBACK_CATEGORY_ICON = {expense:'receipt', income:'arrow-down-left', transfer:'arrow-left-right', balance:'scale'};
  function categoryIcon(name, flow) {
    const key = String(name||'');
    for (const [word, icon] of CATEGORY_ICONS) if (key.includes(word)) return icon;
    return FALLBACK_CATEGORY_ICON[flow] || 'ellipsis';
  }

  // 分类自选图标查找（消费端共用，唯一实现）：state.categories 是账本权威
  // 镜像，按 flow|label 取 category.icon（lucide:<slug> / custom:<字素> /
  // PNG data URL）。索引缓存在 WeakMap 上、以 categories 数组引用为键：
  // 账本更新/切换账号会换新数组，旧索引随数组回收，绝不跨账本复用；同一
  // 批次逐笔只做 O(1) 查表，不重复扫描分类列表。数组长度变化（本地模式下
  // 的 push/splice）会让索引失效重建。
  // 索引里存的是分类对象本身、icon 在查表时现读：原地改 icon（旧闭包
  // Object.assign(c, next) 路径）也立即生效，不会拿陈旧副本。
  const EMPTY_CATEGORY_ICON_INDEX = new Map();
  const categoryIconIndexCache = new WeakMap();
  function categoryIconListOf(stateOrCategories) {
    if (Array.isArray(stateOrCategories)) return stateOrCategories;
    const list = stateOrCategories && stateOrCategories.categories;
    return Array.isArray(list) ? list : null;
  }
  function categoryIconIndexOf(stateOrCategories) {
    const list = categoryIconListOf(stateOrCategories);
    if (!list) return EMPTY_CATEGORY_ICON_INDEX;
    const cached = categoryIconIndexCache.get(list);
    if (cached && cached.length === list.length) return cached.map;
    const map = new Map();
    for (const category of list) {
      if (!category || !category.label) continue;
      // 与旧的逐类 set 一致：同 flow|label 出现多行时后者覆盖（唯一性由写入层保证）。
      map.set(`${category.flow}|${category.label}`, category);
    }
    categoryIconIndexCache.set(list, { length: list.length, map });
    return map;
  }
  const iconOfCategory = category => (category && typeof category.icon === 'string' && category.icon ? category.icon : undefined);
  // 原始名称回退：显示层用映射后/兜底后的 label 查图标，命中不到时再按
  // 交易里的原始 category 查一次（旧账本映射前的分类仍能带回自定义图标）。
  function categoryIconValue(stateOrCategories, label, flow, rawLabel = label) {
    const index = categoryIconIndexOf(stateOrCategories);
    const icon = iconOfCategory(index.get(`${flow}|${label}`));
    if (icon) return icon;
    return rawLabel !== label ? iconOfCategory(index.get(`${flow}|${rawLabel}`)) : undefined;
  }
  // 图标渲染（消费端共用，唯一实现）：优先交给 categoryIconMarkup 输出
  // lucide/custom/PNG 的装饰性标记；核心未提供该能力（旧 vm 替身/未升级宿主）
  // 或渲染抛错时，只映射合法的 lucide:<slug>，其余退回调用方给的默认 slug。
  // 渲染结果按「渲染函数身份 + label|flow|icon」记忆：同一批次里同一分类
  // （尤其是 PNG 缩略图）逐笔重复渲染时不再重复解码；WeakMap 以渲染函数为键，
  // 宿主替换/测试替身分发时自然换一份缓存，不会串用旧的输出。单份缓存
  // 上限 64 条、且只缓存键长不超过 48K 的输入（一条 PNG 上限 32KB），
  // 内存占用有界；超长键直接渲染不入缓存。
  const ICON_SPAN_CACHE_LIMIT = 64;
  const ICON_SPAN_CACHE_KEY_LIMIT = 48 * 1024;
  const iconSpanCaches = new WeakMap();
  function renderedIconSpan(render, label, flow, icon) {
    const key = `${label}\u0000${flow}\u0000${icon}`;
    const cacheable = key.length <= ICON_SPAN_CACHE_KEY_LIMIT;
    let cache = null;
    if (cacheable) {
      cache = iconSpanCaches.get(render);
      if (!cache) { cache = new Map(); iconSpanCaches.set(render, cache); }
      const cached = cache.get(key);
      if (cached !== undefined) return cached;
    }
    let markup = '';
    try {
      const value = render({ label, flow, icon });
      if (typeof value === 'string' && value) markup = value;
    } catch (error) { /* 自定义图标失败退回默认图标 */ }
    // 只缓存成功输出：空结果（渲染函数缺席/抛错/返回非字符串）不入缓存，
    // 宿主恢复后仍可重新渲染，不被一次失败粘住。
    if (cache && markup) {
      if (cache.size >= ICON_SPAN_CACHE_LIMIT) cache.delete(cache.keys().next().value);
      cache.set(key, markup);
    }
    return markup;
  }
  function categoryIconSpan(label, flow, icon, fallbackSlug) {
    const exported = root.QingZhangCofferLocal;
    const render = exported && typeof exported.categoryIconMarkup === 'function' ? exported.categoryIconMarkup : null;
    if (render) {
      const markup = renderedIconSpan(render, label, flow, icon);
      if (markup) return markup;
    }
    const lucide = /^lucide:([a-z0-9]+(?:-[a-z0-9]+)*)$/.exec(String(icon || ''));
    return iconSlotMarkup(lucide ? lucide[1] : (fallbackSlug || categoryIcon(label, flow)));
  }

  // 可选分类图标 slug：精确取自 dist/hz/bundle.css 中真实存在的
  // .hz-i--<slug>{--i:url("data:image/svg+xml...")} 规则（由 node 解析生成，
  // 当前 221 个）。tests/category-icons.test.mjs 会逐项对照 bundle.css，
  // 增删素材时必须同步该数组，不得凭猜测手写。
  const categoryIconNames = Object.freeze([
    'house','book-open','users','heart-handshake','landmark','wallet','compass','bell','bell-ring','search',
    'settings','shield-check','shield','shield-alert','lock','lock-open','eye','eye-off','plus','minus',
    'arrow-up-right','arrow-down-left','arrow-left-right','arrow-right','arrow-left','arrow-up','arrow-down',
    'download','upload','file-up','file-spreadsheet','file-text','file-check','link','qr-code','copy','check',
    'x','chevron-right','chevron-down','chevron-left','chevron-up','ellipsis','filter','calendar',
    'calendar-clock','receipt','split','scale','hand-coins','coins','piggy-bank','credit-card','banknote',
    'plane','utensils','shopping-bag','shopping-cart','car','bus','train-front','heart-pulse',
    'graduation-cap','gift','zap','coffee','trending-up','trending-down','chart-pie','chart-column',
    'chart-line','circle-help','log-out','log-in','sun','moon','type','languages','globe','smartphone',
    'key-round','fingerprint','user','user-plus','user-check','vote','clipboard-check','clock','hourglass',
    'triangle-alert','info','circle-check','circle-x','refresh-cw','wifi-off','pause','play','power',
    'sliders-horizontal','message-circle','send','mic','camera','scan-line','scan-face','id-card','mail',
    'phone','map-pin','ticket','hotel','backpack','paw-print','baby','paperclip','history','list',
    'list-checks','inbox','external-link','share-2','badge-check','tag','trash-2','pencil','menu','flag',
    'target','repeat','image','folder','store','fuel','shirt','dumbbell','music','wifi','droplets','mountain',
    'sunrise','waves','layout-grid','contrast','percent','hash','gauge','timer','plug','life-buoy',
    'book-marked','megaphone','printer','hand-helping','building-2','accessibility','sparkles','quote',
    'layers','archive','tags','star','scroll-text','gavel','database','server','file-lock','circle-pause',
    'check-check','file-search','folder-open','undo-2','list-filter','circle-alert','layout-dashboard',
    'sun-moon','a-large-small','users-round','circle-dot','heart','cookie','file-x','house-plus','sprout',
    'smartphone-nfc','globe-lock','key','circle-play','arrow-up-down','unlink','monitor','laptop',
    'shield-off','user-x','receipt-text','wallet-cards','calculator','signature','stamp','mail-check',
    'message-square','bell-off','toggle-right','circle-user','crown','scan-text','file-image','rotate-cw',
    'crop','chart-area','arrow-down-to-line','wallet-minimal','handshake','party-popper','calendar-check',
    'calendar-days','keyboard','file-down','cloud-upload','moon-star','bike','zoom-in',
  ]);
  const CATEGORY_ICON_NAME_SET = new Set(categoryIconNames);

  // 用户自选图标协议（保存与渲染共用同一套无 DOM 校验）：
  //   lucide:<slug>                       bundle.css 中真实存在的 Lucide 图标
  //   custom:<单个可见 Unicode 字素>       emoji / ZWJ 序列 / 汉字等
  //   data:image/png;base64,<base64>      ≤64px 的完整 PNG 缩略图
  // 其余（含 auto、旧账本缺省值）一律返回空串，由调用方回退到 categoryIcon。
  const LUCIDE_ICON_PREFIX = 'lucide:';
  const CUSTOM_ICON_PREFIX = 'custom:';
  const PNG_ICON_PREFIX = 'data:image/png;base64,';
  const CUSTOM_ICON_MAX_LENGTH = 64; // UTF-16 code units，足够容纳 ZWJ emoji 序列
  const PNG_ICON_MAX_LENGTH = 32768; // 含前缀；解码上限约 24KB
  const PNG_ICON_MAX_SIDE = 64;

  // 字素切分优先 Intl.Segmenter；老浏览器退化为手写聚类（覆盖组合符、
  // 变体选择符、emoji 修饰符、ZWJ 序列、keycap、区域旗帜对）。
  const graphemeSegmenter = (() => {
    try {
      if (typeof Intl === 'object' && Intl && typeof Intl.Segmenter === 'function') {
        return new Intl.Segmenter(undefined, { granularity:'grapheme' });
      }
    } catch (error) { /* fall through to the manual fallback */ }
    return null;
  })();
  const ICON_EXTEND_PATTERN = /^[\p{M}\u200d\u20e3\ufe0e\ufe0f\u{1f3fb}-\u{1f3ff}\u{e0020}-\u{e007f}]$/u;
  const ICON_REGIONAL_PATTERN = /^[\u{1f1e6}-\u{1f1ff}]$/u;
  function fallbackGraphemes(text) {
    const clusters = [];
    let current = '', regionalRun = 0, joinNext = false;
    for (const char of text) {
      const code = char.codePointAt(0), regional = ICON_REGIONAL_PATTERN.test(char);
      if (!current) {
        current = char;
        regionalRun = regional ? 1 : 0;
        joinNext = code === 0x200d;
        continue;
      }
      const extendsPrevious = ICON_EXTEND_PATTERN.test(char) || joinNext || (regional && regionalRun % 2 === 1);
      if (extendsPrevious) {
        current += char;
        regionalRun = regional ? regionalRun + 1 : 0;
      } else {
        clusters.push(current);
        current = char;
        regionalRun = regional ? 1 : 0;
      }
      joinNext = code === 0x200d;
    }
    if (current) clusters.push(current);
    return clusters;
  }
  function iconGraphemes(text) {
    if (graphemeSegmenter) {
      const segments = [];
      for (const part of graphemeSegmenter.segment(text)) segments.push(part.segment);
      return segments;
    }
    return fallbackGraphemes(text);
  }
  function isIconStructuralPoint(code) {
    if (code === 0x200d || code === 0xfe0e || code === 0xfe0f || code === 0x20e3) return true;
    if (code >= 0x1f3fb && code <= 0x1f3ff) return true;
    return code >= 0xe0020 && code <= 0xe007f;
  }
  const ICON_MARK_PATTERN = /^\p{M}$/u;
  // 空白、控制符、格式符（含零宽/方向标记/BOM）、行段分隔符与私用区一律不算
  // 可见内容。刻意不排除 Cn（未分配码位）：新版本 Unicode 的 emoji 在旧引擎
  // 里仍是 Cn，按版本数据拒绝会误伤未来字符。
  const ICON_INVISIBLE_PATTERN = /[\s\p{Cc}\p{Cf}\p{Zl}\p{Zp}\p{Co}]/u;
  // 可见性：至少一个非空白/控制/格式/组合/零宽/私用字符；组合符只允许
  // 依附在已出现的可见基字符之后（排除纯组合符串）。
  function isVisibleIconGrapheme(text) {
    let visible = false;
    for (const char of text) {
      const code = char.codePointAt(0);
      if (isIconStructuralPoint(code)) continue;
      if (code >= 0xd800 && code <= 0xdfff) return false;
      if (ICON_MARK_PATTERN.test(char)) {
        if (!visible) return false;
        continue;
      }
      if (ICON_INVISIBLE_PATTERN.test(char)) return false;
      visible = true;
    }
    return visible;
  }
  function normalizeCustomIcon(payload) {
    if (!payload || payload.length > CUSTOM_ICON_MAX_LENGTH) return '';
    const graphemes = iconGraphemes(payload);
    if (graphemes.length !== 1) return '';
    if (!isVisibleIconGrapheme(graphemes[0])) return '';
    return CUSTOM_ICON_PREFIX + graphemes[0];
  }

  // 严格 base64（仅标准字母表、长度 4 的倍数、仅末尾 1-2 个 '='）。
  const BASE64_ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
  const BASE64_DECODE = (() => {
    const table = Object.create(null);
    for (let i = 0; i < BASE64_ALPHABET.length; i++) table[BASE64_ALPHABET[i]] = i;
    return table;
  })();
  const PNG_BASE64_PATTERN = /^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/;
  // 不依赖 Buffer/atob 的最小解码器；输入已通过严格 base64 校验。
  // 末尾填充未覆盖的低位必须为 0（canonical base64），否则视为填 0 之外的
  // 伪编码拒绝，避免同一 PNG 有多种字符串表示。
  function decodeBase64Icon(payload) {
    const data = payload.replace(/=+$/, '');
    const bytes = new Uint8Array((data.length * 3) >> 2);
    let buffer = 0, bits = 0, index = 0;
    for (let i = 0; i < data.length; i++) {
      const value = BASE64_DECODE[data[i]];
      if (value === undefined) return null;
      buffer = (buffer << 6) | value;
      bits += 6;
      if (bits >= 8) {
        bits -= 8;
        bytes[index++] = (buffer >> bits) & 255;
      }
    }
    if (bits > 0 && (buffer & ((1 << bits) - 1)) !== 0) return null;
    return index ? bytes.subarray(0, index) : null;
  }
  function pngUint32(bytes, offset) {
    return ((bytes[offset] << 24) | (bytes[offset + 1] << 16) | (bytes[offset + 2] << 8) | bytes[offset + 3]) >>> 0;
  }
  function pngChunkType(bytes, offset) {
    for (let i = 0; i < 4; i++) {
      const code = bytes[offset + i];
      if (!((code >= 65 && code <= 90) || (code >= 97 && code <= 122))) return '';
    }
    return String.fromCharCode(bytes[offset], bytes[offset + 1], bytes[offset + 2], bytes[offset + 3]);
  }
  // IHDR 允许的位深（PNG 规范表 11.1）；其他组合即使浏览器能容错也不接受。
  const PNG_DEPTHS_BY_COLOR_TYPE = { 0:[1, 2, 4, 8, 16], 2:[8, 16], 3:[1, 2, 4, 8], 4:[8, 16], 6:[8, 16] };
  // 结构校验：PNG 签名 + IHDR 首位（宽高 >0 且最长边 ≤64）+ 至少一个 IDAT
  // + IEND 收尾且无尾随字节。只做有界的内存扫描，不解压、不依赖 DOM。
  // 有意不校验各 chunk 的 CRC（浏览器解码时会自行拒绝坏图，且这里只用它
  // 作为 <img src>，不存在脚本执行面）。
  function isPngThumbnail(bytes) {
    if (!bytes || bytes.length < 45) return false;
    const signature = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
    for (let i = 0; i < signature.length; i++) if (bytes[i] !== signature[i]) return false;
    let offset = 8, sawHeader = false, sawData = false;
    while (offset + 12 <= bytes.length) {
      const length = pngUint32(bytes, offset);
      if (length > 0x7fffffff) return false;
      const type = pngChunkType(bytes, offset + 4);
      if (!type) return false;
      const dataStart = offset + 8, next = dataStart + length + 4;
      if (next > bytes.length) return false;
      if (!sawHeader) {
        if (type !== 'IHDR' || length !== 13) return false;
        const width = pngUint32(bytes, dataStart), height = pngUint32(bytes, dataStart + 4);
        if (!width || !height || width > PNG_ICON_MAX_SIDE || height > PNG_ICON_MAX_SIDE) return false;
        const depth = bytes[dataStart + 8], colorType = bytes[dataStart + 9];
        if (!PNG_DEPTHS_BY_COLOR_TYPE[colorType] || !PNG_DEPTHS_BY_COLOR_TYPE[colorType].includes(depth)) return false;
        // compression / filter 必须为 0；interlace 只能是 0(无) 或 1(Adam7)。
        if (bytes[dataStart + 10] !== 0 || bytes[dataStart + 11] !== 0 || bytes[dataStart + 12] > 1) return false;
        sawHeader = true;
      } else if (type === 'IHDR') return false;
      else if (type === 'IDAT') sawData = true;
      else if (type === 'IEND') return length === 0 && sawData && next === bytes.length;
      offset = next;
    }
    return false;
  }
  function normalizePngIcon(raw) {
    if (raw.length > PNG_ICON_MAX_LENGTH || !raw.startsWith(PNG_ICON_PREFIX)) return '';
    const payload = raw.slice(PNG_ICON_PREFIX.length);
    if (!payload || payload.length % 4 !== 0 || !PNG_BASE64_PATTERN.test(payload)) return '';
    const bytes = decodeBase64Icon(payload);
    if (!bytes || !isPngThumbnail(bytes)) return '';
    return PNG_ICON_PREFIX + payload;
  }
  function normalizeCategoryIcon(raw) {
    if (typeof raw !== 'string' || !raw || raw === 'auto' || raw === 'none') return '';
    if (raw.length > PNG_ICON_MAX_LENGTH) return '';
    if (raw.startsWith(LUCIDE_ICON_PREFIX)) {
      const slug = raw.slice(LUCIDE_ICON_PREFIX.length);
      // 先做长度上限再做正则（素材 slug 远短于 64，避免超长串上的回溯）。
      // 只接受小写 slug 与 CATEGORY_ICON_NAME_SET 的精确成员；空白、大小写
      // 变体、额外字符、未知素材全部拒绝。
      if (!slug || slug.length > 64) return '';
      if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(slug)) return '';
      return CATEGORY_ICON_NAME_SET.has(slug) ? LUCIDE_ICON_PREFIX + slug : '';
    }
    if (raw.startsWith(CUSTOM_ICON_PREFIX)) return normalizeCustomIcon(raw.slice(CUSTOM_ICON_PREFIX.length));
    if (raw.startsWith('data:')) return normalizePngIcon(raw);
    return '';
  }

  // 渲染：返回完整的装饰性元素 HTML（无 DOM 依赖，所有用户文本 HTML 转义）。
  // custom 用内联 SVG 承载在 .hz-i 槽位（尺寸随 .hz-cat/--sm/--lg 缩放），
  // PNG 用 .hz-i 的 <img>（object-fit:contain）；均内联清掉 .hz-i 的方块底色，
  // 不新增/依赖任何 CSS 规则。
  const ICON_HTML_ESCAPES = { '&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;' };
  const escapeIconHtml = value => String(value).replace(/[&<>"']/g, char => ICON_HTML_ESCAPES[char]);
  function iconSlotMarkup(slug) {
    return `<span class="hz-i hz-i--${slug}" aria-hidden="true"></span>`;
  }
  function categoryIconMarkup(options) {
    const source = options && typeof options === 'object' ? options : {};
    const label = typeof source.label === 'string' ? source.label : '';
    const flow = typeof source.flow === 'string' ? source.flow : '';
    // 缺 label（非对象 / 空串 / 非字符串）一律安全回退到 categoryIcon 口径：
    // 槽位属于某个分类，分类身份缺失时不渲染自选图标；任何输入都不抛错。
    const icon = label ? normalizeCategoryIcon(typeof source.icon === 'string' ? source.icon : '') : '';
    if (icon.startsWith(LUCIDE_ICON_PREFIX)) return iconSlotMarkup(icon.slice(LUCIDE_ICON_PREFIX.length));
    if (icon.startsWith(CUSTOM_ICON_PREFIX)) {
      const grapheme = escapeIconHtml(icon.slice(CUSTOM_ICON_PREFIX.length));
      return `<svg class="hz-i" viewBox="0 0 24 24" aria-hidden="true" focusable="false" style="background:none;mask:none;-webkit-mask:none"><text x="12" y="12" text-anchor="middle" dominant-baseline="central" font-size="20" fill="currentColor">${grapheme}</text></svg>`;
    }
    if (icon.startsWith(PNG_ICON_PREFIX)) {
      return `<img class="hz-i" src="${icon}" alt="" aria-hidden="true" decoding="async" draggable="false" style="object-fit:contain;background:none;border-radius:inherit">`;
    }
    const slug = categoryIcon(label, flow);
    return iconSlotMarkup(CATEGORY_ICON_NAME_SET.has(slug) ? slug : 'ellipsis');
  }

  // The successful GET and subsequent writes share the same origin and ledger endpoint.
  let ledgerAcceptsGzip = false;
  function setLedgerUploadEncoding(responseHeaders) {
    ledgerAcceptsGzip = responseHeaders?.get?.('Accept-Encoding')?.toLowerCase() === 'gzip';
  }

  const MIN_GZIP_BYTES = 64 * 1024;
  async function compressLedgerBody(json) {
    // UTF-8 is at most three bytes per UTF-16 code unit. Avoid allocating a Blob for small ledgers.
    if (!ledgerAcceptsGzip || json.length * 3 < MIN_GZIP_BYTES || !root.CompressionStream || !root.Blob || !root.Response) return null;
    try {
      const source = new root.Blob([json]);
      if (source.size < MIN_GZIP_BYTES) return null;
      const stream = source.stream().pipeThrough(new root.CompressionStream('gzip'));
      const compressed = await new root.Response(stream).blob();
      return compressed.size < source.size ? compressed : null;
    } catch {
      // Compression is optional. No request has been sent yet.
      return null;
    }
  }

  // Writes use the same /api/ledger + expectedRevision protocol as the old UI.
  // The localdev server routes this protocol to its file ledger adapter.
  async function saveWithRevision({ snapshot, revision, authHeaders, intent, fetchImpl = root.fetch }) {
    const document = { ...snapshot, format: 'qingzhang-backup', version: 2 };
    const headers = { 'Content-Type': 'application/json', ...(await authHeaders()) };
    const json = JSON.stringify({ expectedRevision: revision, ledger: document, intent });
    const compressed = await compressLedgerBody(json);
    if (compressed) headers['Content-Encoding'] = 'gzip';
    const response = await fetchImpl('/api/ledger', { method: 'POST', headers, body: compressed || json });
    if (response.status === 401) throw Error('登录已过期，请重新登录。');
    if (response.status === 409) {
      const data = await response.json().catch(() => ({}));
      // error.message 保留服务端原文（既有各页 toast/存储警告直接展示它，
      // tests/test-ui.mjs 的 409 场景钉死原文案）。分类页需要双语展示时按
      // error.code === 'REVISION_CONFLICT' 走 i18n cat.stale（见页面 catch）。
      const error = Error(data.message || '账本已在其他页面更新，请刷新核对后再保存。');
      error.code = 'REVISION_CONFLICT';
      throw error;
    }
    if (!response.ok) {
      const data = await response.json().catch(() => ({}));
      throw Error(data.message || `账本保存失败（${response.status}），输入仍保留。`);
    }
    const data = await response.json();
    if (!Number.isInteger(data.revision) || data.revision !== revision + 1) throw Error('服务未确认保存版本，输入仍保留。');
    return data.revision;
  }

  // Home「Money in and out」纯函数：期间预设与粒度解析（DOM 无关，测试直接跑这里）。
  // dayOfMonth1 与 threeMonthsFrom 不依赖 ledger-core，方便 vm 环境单测。
  function dayOffsetByDays(date, n) {
    const d = new Date(date + 'T12:00:00Z');
    d.setUTCDate(d.getUTCDate() + n);
    return d.toISOString().slice(0, 10);
  }
  function homePeriodRange(period, todayStr, custom = {}) {
    if (period === '15d') return { from: dayOffsetByDays(todayStr, -14), to: todayStr };
    if (period === 'month') return { from: todayStr.slice(0, 7) + '-01', to: todayStr };
    if (period === '3m') {
      const d = new Date(todayStr + 'T12:00:00');
      const first = new Date(d.getFullYear(), d.getMonth() - 2, 1); // 当月 1 日前推 2 个月
      return { from: `${first.getFullYear()}-${String(first.getMonth() + 1).padStart(2, '0')}-01`, to: todayStr };
    }
    if (period === 'custom') return { from: custom.from || '', to: custom.to || '' };
    return { from: '', to: '' }; // all
  }
  function resolveHomeUnit(unit, from, to) {
    const span = (Date.parse(to) - Date.parse(from)) / 86400000;
    // ledger-core 对 >730 天的 day 请求内部会翻转为 month（限流），锁定档也对齐这个行为。
    if (unit === 'day') return Number.isFinite(span) && span > 730 ? 'month' : 'day';
    if (unit === 'week' || unit === 'month') return unit;
    return Number.isFinite(span) && span <= 45 ? 'day' : Number.isFinite(span) && span <= 180 ? 'week' : 'month';
  }

  // Home「Money in and out」独立坐标、时间桶选择与浮层边界（DOM 无关）。
  // 收入与支出分别取自己的最大值；零值始终映射到共同的底部零线。
  // 单序列视图（money-in/money-out/balance）用 series 参数走带符号值域：
  // balance 由 homeBalanceSeries 逐桶累加 net 得到，可为负；值域取对称 bound，
  // 0 线固定在绘制带中央，负余额不会被 clamp 到零线以下。
  const SERIES_KEYS = { 'money-in':'income', 'money-out':'expense', 'balance':'net' };
  function homeTrendGeometry(points, { independent = false, showExpense = true, series = '', width = 600, height = 160 } = {}) {
    const bins = Array.isArray(points) ? points : [];
    const amount = (point, key) => {
      const value = Number(point?.[key]);
      return Number.isFinite(value) && value > 0 ? value : 0;
    };
    const signed = (point, key) => {
      const value = Number(point?.[key]);
      return Number.isFinite(value) ? value : 0;
    };
    const values = key => bins.map(point => amount(point, key));
    const incomeMax = Math.max(1, ...values('income'));
    const expenseMax = Math.max(1, ...values('expense'));
    const sharedMax = Math.max(1, ...values('income'), ...(showExpense ? values('expense') : []));
    const count = bins.length, denominator = Math.max(1, count - 1);
    const x = index => count ? index / denominator * width : 0;
    const y = (key, index) => {
      const max = independent ? (key === 'income' ? incomeMax : expenseMax) : sharedMax;
      return height - amount(bins[index], key) / max * (height - 8) - 4;
    };
    const seriesKey = SERIES_KEYS[series] || '';
    if (seriesKey) {
      // 带符号单序列值域：顶部 4、底部 height-4，与双轴视图绘制带一致；
      // 对称 bound 保证 0 在图内且正负两侧同时可见；全零/单桶序列退化为 ±1。
      const seriesValues = bins.map(point => signed(point, seriesKey));
      const seriesMax = seriesValues.reduce((acc, v) => Math.max(acc, v), 0);
      const seriesMin = seriesValues.reduce((acc, v) => Math.min(acc, v), 0);
      const seriesBound = Math.max(1, Math.abs(seriesMax), Math.abs(seriesMin));
      const seriesY = seriesValues.map(value => height - (value + seriesBound) / (2 * seriesBound) * (height - 8) - 4);
      return { incomeMax, expenseMax, sharedMax, count, x,
        seriesKey, seriesMax, seriesMin, seriesBound,
        seriesY, zeroY: (height - 4 + 4) / 2 };
    }
    return { incomeMax, expenseMax, sharedMax, count, x,
      incomeY: bins.map((_, index) => y('income', index)),
      expenseY: bins.map((_, index) => y('expense', index)),
      zeroY: height - 4,
    };
  }
  // Balance 视图余额序列：当前范围内从第一桶起逐桶累加 net（income-expense，ledger-core summary 同口径）。
  // 切换时间范围即切换累计口径（15d/月/3m 各自从各自第一桶起算），不回溯账本更早记录。
  function homeBalanceSeries(points) {
    const bins = Array.isArray(points) ? points : [];
    let running = 0;
    return bins.map((point, index) => {
      const income = Number(point?.income), expense = Number(point?.expense);
      if (Number.isFinite(income) && Number.isFinite(expense)) running += income - expense;
      return { ...point, net:running, index };
    });
  }
  function homeTrendBucketIndex(clientX, rect, count, width = 600) {
    if (!Number.isInteger(count) || count < 1 || !Number.isFinite(rect?.width) || rect.width <= 0) return -1;
    const ratio = (Number(clientX) - Number(rect.left || 0)) / rect.width;
    if (!Number.isFinite(ratio) || ratio < 0 || ratio > 1) return -1;
    const x = ratio * width;
    if (count === 1) return 0;
    return Math.max(0, Math.min(count - 1, Math.round(x / width * (count - 1))));
  }
  function homeTrendKeyIndex(key, index, count) {
    if (key === 'Home') return 0;
    if (key === 'End') return Math.max(0, count - 1);
    if (key === 'ArrowLeft' || key === 'ArrowRight') return Math.max(0, Math.min(count - 1, index + (key === 'ArrowLeft' ? -1 : 1)));
    return -1;
  }
  function homeTrendTooltipPosition(pointerX, containerWidth, tooltipWidth, containerHeight = 0, pointerY = 0, tooltipHeight = 0) {
    const availableWidth = Math.max(0, Number(containerWidth) || 0);
    const width = Math.max(0, Math.min(Number(tooltipWidth) || 0, availableWidth));
    const left = Math.max(0, Math.min((Number(pointerX) || 0) + 12, availableWidth - width));
    const height = Math.max(0, Number(containerHeight) || 0);
    const top = Math.max(0, Math.min((Number(pointerY) || 0) - (Number(tooltipHeight) || 0) - 12, height - (Number(tooltipHeight) || 0)));
    return { left, top };
  }
  const MINUS = '\u2212'; // 真减号（与 hz-ui-app 的展示口径一致）
  function homeTrendReadout(point, currency = 'CNY', series = '') {
    if (!point || point.date === null || point.date === undefined || point.income === null || point.income === undefined
      || point.expense === null || point.expense === undefined || !Number.isFinite(Number(point.income)) || !Number.isFinite(Number(point.expense))) return null;
    const date = String(point.date);
    // 单序列视图：net 由调用方（homeBalanceSeries）注入；缺失时视为数据不完整，返回 null 而非编造 0。
    if (series === 'money-in') return { date, income:money(point.income, currency), expense:money(point.expense, currency), seriesValue:money(point.income, currency) };
    if (series === 'money-out') return { date, income:money(point.income, currency), expense:money(point.expense, currency), seriesValue:money(point.expense, currency) };
    if (series === 'balance') {
      if (point.net === null || point.net === undefined || !Number.isFinite(Number(point.net))) return null;
      return { date, income:money(point.income, currency), expense:money(point.expense, currency), seriesValue:money(point.net, currency), netSigned:point.net >= 0 ? money(point.net, currency) : MINUS + money(Math.abs(point.net), currency) };
    }
    return { date, income:money(point.income, currency), expense:money(point.expense, currency) };
  }

  // Personal sorting rules: merchant means exactRules only, keyword means rules only.
  // These helpers never mutate their input; the UI applies the returned dictionaries
  // to commitCategory's pending copy and waits for its acknowledged revision.
  const own = (object, key) => Object.prototype.hasOwnProperty.call(object || {}, key);
  const normalizeRuleMatch = value => String(value ?? '').replace(/^`+/, '').replace(/\u3000/g, ' ').replace(/\s+/g, ' ').trim().toLowerCase();
  const ruleDictionary = (rules, kind) => kind === 'merchant' ? rules.exactRules : rules.rules;
  function assertRuleKind(kind) {
    if (!['merchant', 'keyword'].includes(kind)) throw Error('Choose Exact shop or Keyword.');
  }
  function updateSortingRule(snapshot, draft) {
    const kind = draft?.kind, originalKind = draft?.originalKind || '', originalKey = String(draft?.originalKey || '');
    assertRuleKind(kind);
    if (originalKey) assertRuleKind(originalKind);
    const match = normalizeRuleMatch(draft?.match), category = String(draft?.category || '');
    if (!match) throw Error('Enter a shop name or keyword first.');
    if (!category.trim()) throw Error('Choose a valid personal category.');
    const exactRules = { ...(snapshot?.exactRules || {}) }, rules = { ...(snapshot?.rules || {}) };
    const next = { exactRules, rules };
    const source = originalKey ? ruleDictionary(next, originalKind) : null;
    if (originalKey && !own(source, originalKey)) throw Error('This rule no longer exists. Refresh and try again.');
    const target = ruleDictionary(next, kind);
    const conflict = Object.keys(target).find(key => normalizeRuleMatch(key) === match && !(originalKey && kind === originalKind && key === originalKey));
    if (conflict !== undefined) throw Error(`A ${kind === 'merchant' ? 'merchant' : 'keyword'} rule already matches “${conflict}”.`);
    if (originalKey) delete source[originalKey];
    // defineProperty also handles a literal "__proto__" as data, not as a prototype setter.
    Object.defineProperty(target, match, { value:category, enumerable:true, configurable:true, writable:true });
    // 停用标记按 (kind, match) 键：同 kind 改名时标记随新 match 迁移；
    // 跨 kind 编辑时旧 kind 的停用标记删除（新 kind 下按启用态重建）。
    const disabledRules = pruneDisabledRules({ ...snapshot, exactRules, rules });
    if (originalKey && kind === originalKind && originalKey !== match && isRuleDisabled(snapshot, originalKind, originalKey)) {
      disabledRules[kind] = { ...(disabledRules[kind] || {}) };
      Object.defineProperty(disabledRules[kind], match, { value:true, enumerable:true, configurable:true, writable:true });
    }
    return { ...snapshot, exactRules, rules, ...(Object.keys(disabledRules).length || own(snapshot || {}, 'disabledRules') ? { disabledRules } : {}) };
  }
  function deleteSortingRule(snapshot, { kind, match } = {}) {
    assertRuleKind(kind);
    const exactRules = { ...(snapshot?.exactRules || {}) }, rules = { ...(snapshot?.rules || {}) };
    const dictionary = ruleDictionary({ exactRules, rules }, kind), key = String(match ?? '');
    if (!own(dictionary, key)) throw Error('This rule no longer exists. Refresh and try again.');
    delete dictionary[key];
    // 删除规则时一并清理它的停用标记（不留孤儿标记）。
    const disabledRules = pruneDisabledRules({ ...snapshot, exactRules, rules });
    return { ...snapshot, exactRules, rules, ...(Object.keys(disabledRules).length || own(snapshot || {}, 'disabledRules') ? { disabledRules } : {}) };
  }

  // ---------- 规则启停（账本顶层 disabledRules，缺席/null = 全部启用） ----------
  // 形状：{ merchant: { [match]: true }, keyword: { [match]: true } }，match 为
  // normalizeRuleMatch 后的键（与 rules/exactRules 字典键同口径）。停用只影响
  // 新导入/新预测（分类器按 config.disabledRules 过滤个人规则），不改已有交易。
  function isRuleDisabled(snapshot, kind, match) {
    assertRuleKind(kind);
    const bucket = snapshot?.disabledRules?.[kind];
    return Boolean(bucket && Object.prototype.propertyIsEnumerable.call(bucket, String(match ?? '')) && bucket[String(match ?? '')] === true);
  }
  // 清理孤儿停用标记：规则字典里已不存在的 match 不再保留标记（删除/跨 kind
  // 编辑后的字典一致性；输入不被改动，返回新对象）。
  function pruneDisabledRules(snapshot) {
    const source = snapshot?.disabledRules;
    const next = {};
    for (const kind of ['merchant', 'keyword']) {
      const bucket = source?.[kind];
      if (!bucket || typeof bucket !== 'object') continue;
      const dictionary = ruleDictionary(snapshot || {}, kind) || {};
      const kept = {};
      for (const key of Object.keys(bucket)) {
        if (bucket[key] === true && own(dictionary, key)) Object.defineProperty(kept, key, { value:true, enumerable:true, configurable:true, writable:true });
      }
      if (Object.keys(kept).length) next[kind] = kept;
    }
    return next;
  }
  function setRuleDisabled(snapshot, { kind, match, disabled } = {}) {
    assertRuleKind(kind);
    const key = String(match ?? '');
    const dictionary = ruleDictionary(snapshot || {}, kind) || {};
    if (!own(dictionary, key)) throw Error('This rule no longer exists. Refresh and try again.');
    const pruned = pruneDisabledRules(snapshot);
    if (disabled) {
      const bucket = { ...(pruned[kind] || {}) };
      Object.defineProperty(bucket, key, { value:true, enumerable:true, configurable:true, writable:true });
      pruned[kind] = bucket;
    } else if (pruned[kind]) {
      // 启用 = 移除标记；桶空则整桶移除（缺席 = 全部启用）。
      const bucket = { ...pruned[kind] };
      delete bucket[key];
      if (Object.keys(bucket).length) pruned[kind] = bucket; else delete pruned[kind];
    }
    // 全部启用时保留空对象 {}（与缺席语义一致，服务端放行）。
    return { ...snapshot, disabledRules: pruned };
  }

  // ---------- 分类置信度阈值（账本顶层 classifierSettings.threshold） ----------
  // 缺席/null = 旧账本默认 .82（与历史硬编码一致，零迁移）。合法范围
  // [0.5, 0.95]（滑杆 min=50 max=95）；越界/非数字一律抛错，绝不静默钳制。
  const DEFAULT_CLASSIFIER_THRESHOLD = .82;
  function classifierThreshold(snapshot) {
    const value = snapshot?.classifierSettings?.threshold;
    if (value === undefined || value === null) return DEFAULT_CLASSIFIER_THRESHOLD;
    if (typeof value !== 'number' || !Number.isFinite(value) || value < .5 || value > .95) throw Error('Confidence threshold must be between 50% and 95%.');
    return value;
  }
  function setClassifierThreshold(snapshot, percent) {
    // 只接受数字（滑杆 value 由页面 Number() 后传入）；字符串/布尔等一律拒绝。
    // 整数百分比步长 1（滑杆 min=50 max=95 step=1）：历史默认 82 必须可精确
    // 表示——旧 step=5 会把 82 圆整成 80，用户无法回到默认值。
    const number = typeof percent === 'number' ? percent : NaN;
    if (!Number.isFinite(number) || number < 50 || number > 95 || !Number.isInteger(number)) throw Error('Confidence threshold must be an integer between 50 and 95.');
    const threshold = Math.round(number) / 100;
    return { ...snapshot, classifierSettings: { ...(snapshot?.classifierSettings || {}), threshold } };
  }

  function migrationApi() {
    if (!root.QingZhangCategoryMigration) throw Error('Category mapping support is unavailable. Refresh and try again.');
    return root.QingZhangCategoryMigration;
  }
  function pendingCategoryMappings(report) {
    return (report?.categories || []).filter(row => ['deferred', 'unmapped'].includes(row.status)
      && ['expense', 'income'].includes(row.sourceFlow) && row.sourceCategory && Number(row.transactionCount) > 0);
  }
  function categoryMappingTargets(config, flow, storedCategories = []) {
    if (!['expense', 'income'].includes(flow)) return [];
    const M = migrationApi(), legacyMap = config?.legacyCategoryMap || {};
    // 退款 is a normal selectable single-tier income category (visible mapping
    // target); transfer/business labels and hidden categories stay excluded.
    return (config?.categories || []).filter(category => category?.flow === flow && category.label
      && category.hidden !== true && !M.BUSINESS_LABELS.has(category.label)
      && !(storedCategories || []).some(stored => stored?.flow === flow && stored?.label === category.label && stored.hidden === true)
      && legacyMap[category.label] !== null);
  }
  function applyCategoryMappingSelection(snapshot, { sourceKey, target } = {}, config = {}) {
    const separator = String(sourceKey || '').indexOf('|');
    const flow = separator < 0 ? '' : sourceKey.slice(0, separator);
    const label = separator < 0 ? '' : sourceKey.slice(separator + 1);
    if (!['expense', 'income'].includes(flow) || !label) throw Error('This old category cannot be mapped as an ordinary income or expense.');
    const transactionCount = (snapshot?.transactions || []).filter(t => t?.flow === flow && t?.category === label).length;
    if (!transactionCount) throw Error('This old category has no transaction references and does not need a mapping.');
    const categories = (snapshot?.categories || []).map(category => ({ ...category }));
    const resolved = migrationApi().resolve({ label, flow }, config, categories);
    if (!['deferred', 'unmapped'].includes(resolved.status)) throw Error('This old category no longer needs a mapping. Refresh and try again.');
    const destination = categoryMappingTargets(config, flow, categories).find(category => category.label === target);
    if (!destination) throw Error('Choose a visible ordinary category with the same income or expense type.');
    const matches = categories.filter(category => category.flow === flow && category.label === label);
    if (matches.length > 1) throw Error('Duplicate stored categories need manual cleanup before a mapping can be saved.');
    const selected = matches[0];
    if (selected) selected.legacyCategoryMap = destination.label;
    else {
      // An unregistered source still needs a valid backup row. Single-tier:
      // keep its original label/flow; only the explicit user mapping is new.
      // No first-tier parent is written (legacy parent stays on old rows only).
      categories.push({ label, flow, keywords:[], hidden:false, legacyCategoryMap:destination.label });
    }
    return { ...snapshot, categories };
  }

  root.QingZhangCofferLocal = { categoryIcon, categoryIconNames, normalizeCategoryIcon, categoryIconMarkup,
    categoryIconIndexOf, categoryIconValue, categoryIconSpan,
    money, amountDigits, keypad, displayAmount, validateAmount, saveWithRevision, setLedgerUploadEncoding, homePeriodRange, resolveHomeUnit, dayOffsetByDays,
    homeTrendGeometry, homeTrendBucketIndex, homeTrendKeyIndex, homeTrendTooltipPosition, homeTrendReadout, homeBalanceSeries,
    normalizeRuleMatch, updateSortingRule, deleteSortingRule, pendingCategoryMappings, categoryMappingTargets, applyCategoryMappingSelection,
    isRuleDisabled, pruneDisabledRules, setRuleDisabled, classifierThreshold, setClassifierThreshold, DEFAULT_CLASSIFIER_THRESHOLD };
})(typeof window === 'undefined' ? globalThis : window);
