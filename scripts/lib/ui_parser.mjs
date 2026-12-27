/**
 * Schema-agnostic Android / Flutter UI XML DOM parser & dynamic field classifier.
 * Handles both BizTRAQ's section-level newline-concatenated `content-desc` labels
 * and standalone per-field label Views / hints across any sub-module form.
 */

export function decodeXmlEntities(str) {
  if (!str) return '';
  return str
    .replace(/&#(\d+);/g, (_, n) => String.fromCharCode(Number(n)))
    .replace(/&#x([0-9a-fA-F]+);/g, (_, h) => String.fromCharCode(parseInt(h, 16)))
    .replace(/&apos;/g, "'")
    .replace(/&quot;/g, '"')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&amp;/g, '&');
}

export function parseBounds(boundsStr) {
  const m = String(boundsStr || '').match(/\[(\d+),(\d+)\]\[(\d+),(\d+)\]/);
  if (!m) return { x1: 0, y1: 0, x2: 0, y2: 0, w: 0, h: 0, cx: 0, cy: 0 };
  const x1 = Number(m[1]);
  const y1 = Number(m[2]);
  const x2 = Number(m[3]);
  const y2 = Number(m[4]);
  return {
    x1,
    y1,
    x2,
    y2,
    w: Math.max(0, x2 - x1),
    h: Math.max(0, y2 - y1),
    cx: Math.round((x1 + x2) / 2),
    cy: Math.round((y1 + y2) / 2),
  };
}

/**
 * Parses `uiautomator dump` XML into a proper parent-child tree.
 * Supports both double-quoted (`attr="..."`) and single-quoted (`attr='...'`) attributes.
 */
export function parseUiTree(xml) {
  const root = { tag: 'root', attrs: {}, children: [], parent: null };
  const stack = [root];
  const tokenRe = /<(\/?)node((?:\s+[\w:-]+=(?:"[^"]*"|'[^']*'))*)\s*(\/?)>/g;
  const attrRe = /([\w:-]+)=(?:"([^"]*)"|'([^']*)')/g;

  let m;
  while ((m = tokenRe.exec(xml)) !== null) {
    const isClosing = m[1] === '/';
    const attrText = m[2] || '';
    const isSelfClosing = m[3] === '/';

    if (isClosing) {
      if (stack.length > 1) stack.pop();
      continue;
    }

    const attrs = {};
    let a;
    while ((a = attrRe.exec(attrText)) !== null) {
      attrs[a[1]] = decodeXmlEntities(a[2] !== undefined ? a[2] : a[3]);
    }

    const node = {
      tag: 'node',
      cls: (attrs.class || '').replace(/^android\.(widget|view)\./, ''),
      fullClass: attrs.class || '',
      pkg: attrs.package || '',
      text: attrs.text || '',
      desc: attrs['content-desc'] || '',
      hint: attrs.hint || '',
      resId: attrs['resource-id'] || '',
      clickable: attrs.clickable === 'true',
      focusable: attrs.focusable === 'true',
      enabled: attrs.enabled !== 'false',
      checkable: attrs.checkable === 'true',
      checked: attrs.checked === 'true',
      focused: attrs.focused === 'true',
      scrollable: attrs.scrollable === 'true',
      selected: attrs.selected === 'true',
      password: attrs.password === 'true',
      bounds: parseBounds(attrs.bounds),
      rawBounds: attrs.bounds || '',
      children: [],
      parent: stack[stack.length - 1],
    };

    stack[stack.length - 1].children.push(node);
    if (!isSelfClosing) {
      stack.push(node);
    }
  }

  return root;
}

export function flattenNodes(node, out = []) {
  if (node.tag === 'node') out.push(node);
  for (const child of node.children || []) {
    flattenNodes(child, out);
  }
  return out;
}

export function getTreeSignature(root) {
  const all = flattenNodes(root);
  return all
    .filter(n => n.text || n.desc || n.clickable || n.checkable || n.cls === 'EditText' || n.cls === 'ImageView')
    .map(n => `${n.cls}|${n.text}|${n.desc}|${n.checked}|${n.rawBounds}`)
    .join('\n');
}

/**
 * Finds the top header bar and scrollable form container dynamically.
 */
export function findHeaderAndScrollView(root, screenHeight = 2400) {
  const all = flattenNodes(root);
  const scrollView = all.find(
    n => (n.cls === 'ScrollView' || n.scrollable) && n.bounds.h > screenHeight * 0.4,
  );
  const headerBottom = scrollView ? scrollView.bounds.y1 : Math.round(screenHeight * 0.1);

  const headerNodes = all.filter(n => n.bounds.y2 <= headerBottom + 10 && n.bounds.h > 0);
  const titleNode = headerNodes.find(
    n => n.desc && !/save|submit|back|open navigation|home/i.test(n.desc) && n.bounds.cx > 180 && n.bounds.cx < 900,
  );
  const saveButton = headerNodes.find(
    n =>
      (n.cls === 'Button' || n.clickable) &&
      (/save|submit|done|check/i.test(n.desc) || /save|submit/i.test(n.text)),
  );
  const backButton = headerNodes.find(
    n => n.clickable && n.bounds.cx < 200 && n.bounds.cy <= headerBottom,
  );

  return {
    headerBottom,
    title: titleNode ? titleNode.desc || titleNode.text : '',
    saveButton,
    backButton,
    scrollView,
  };
}

/**
 * Classifies a label line (from a BizTRAQ section's newline-separated content-desc)
 * into its expected field category so label lines align cleanly to controls.
 */
export function inferLabelKind(label) {
  const l = String(label || '').trim();
  const lower = l.toLowerCase();
  if (!l) return 'unknown';
  if (/total\s*\(|total result|points possible|score\s*:/i.test(l)) return 'calculated';
  if (/\b(take a? ?photo|take photo|picture|attach photo|photo of|image of|photos?)\b/i.test(lower)) {
    return 'image_upload';
  }
  if (/\b(upload file|attach file|attachment|document|resume|invoice file|pdf|browse file)\b/i.test(lower)) {
    return 'file_upload';
  }
  if (/^signature\b/i.test(lower)) return 'signature';
  if (/\b(date\s*(&|and|\/)\s*time|datetime|timestamp)\b/i.test(lower)) return 'datetime';
  if (/\b(time|start time|end time|check-in time|check-out time)\b/i.test(lower) && !/\bdate\b/i.test(lower)) return 'time';
  if (/\bdate\b/i.test(lower)) return 'date_or_auto';
  if (/\b(note or caption|notes or caption|caption|^notes?$|^comment|^description|type your name|remarks?)\b/i.test(lower)) {
    return 'text_input';
  }
  if (/\?\s*\*?$/.test(l) || /^(is |are |do |does |did |has |have |was |were |no |all |clean |free |correct |trash |mats |ash |trees |lid |gates |crates |pump |windshield |card |stocked |shelves |floor |aisles |cleaning |promo |decals |entry |bollard |name tags |warmers |bakery |fruit |categories |store sets |stock |women|men|refreshed|cupboards|counter|cups|fully|if any|if anything)/i.test(lower)) {
    return 'radio_group';
  }
  if (/\b(location|company|store|category|status|priority|type|department|state|region|assigned to|vendor)\b/i.test(lower)) {
    return 'dropdown_or_auto';
  }
  return 'generic';
}

/**
 * Returns true if a displayed string is empty or a placeholder prompt (NOT real pre-filled data).
 */
export function isPlaceholderValue(text, hint = '') {
  const s = String(text || '').trim();
  if (!s) return true;
  if (hint && s.toLowerCase() === String(hint).trim().toLowerCase()) return true;
  const placeholderRe =
    /^(select\b|choose\b|pick\b|tap to\b|enter\b|type here|please select|--+|none$|n\/a$|mm[-\/]dd[-\/]yyyy|dd[-\/]mm[-\/]yyyy|yyyy[-\/]mm[-\/]dd|hh:mm|maximum \d+ char)/i;
  if (placeholderRe.test(s)) return true;
  // Also handle combined "Label\nSelect..." strings (e.g. "Type\nSelect..." on Licenses & Permits)
  if (s.includes('\n')) {
    const lines = s.split(/\r?\n/).map(l => l.trim()).filter(Boolean);
    if (lines.length >= 2 && placeholderRe.test(lines[lines.length - 1])) return true;
  }
  return false;
}

export function looksLikeDateTimeValue(text) {
  const s = String(text || '').trim();
  return /\b(\d{1,2}[-\/]\d{1,2}[-\/]\d{2,4}|\d{4}[-\/]\d{1,2}[-\/]\d{1,2})\s+\d{1,2}:\d{2}/.test(s);
}

export function looksLikeDateValue(text) {
  const s = String(text || '').trim();
  return /\b(\d{1,2}[-\/]\d{1,2}[-\/]\d{2,4}|\d{4}[-\/]\d{1,2}[-\/]\d{1,2})\b/.test(s);
}

export function looksLikeTimeValue(text) {
  const s = String(text || '').trim();
  return /^\d{1,2}:\d{2}(\s*(am|pm))?$/i.test(s);
}

export function parseRequiredPhotoCount(label) {
  const l = String(label || '');
  const m =
    l.match(/(\d+)\s*photos?\s*(?:minimum|min|required|per\b)/i) ||
    l.match(/(?:minimum|min|at\s+least)\s*(?:of\s*)?(\d+)\s*photos?/i);
  if (m) {
    const n = Number(m[1]);
    if (n >= 1 && n <= 10) return n;
  }
  return 1;
}

export function parseMaxLength(hint, label) {
  const s = `${hint || ''} ${label || ''}`;
  const m = s.match(/(?:maximum|max)\s*(\d+)\s*char/i);
  return m ? Number(m[1]) : 120;
}

/**
 * Extracts structured sections and controls currently mounted inside the ScrollView.
 * Works both for BizTRAQ's card-based sections and flat single-container forms.
 */
export function extractFormSnapshot(root, screenSize = { width: 1080, height: 2400 }) {
  const header = findHeaderAndScrollView(root, screenSize.height);
  const container = header.scrollView || root;
  const safeTop = header.headerBottom + 10;
  const safeBottom = screenSize.height - 90;

  // Determine section containers: direct children of ScrollView (unwrap wrapper Views ONLY when they wrap section containers, NOT leaf controls)
  const isLeafControl = n =>
    n.cls === 'EditText' ||
    n.cls === 'Button' ||
    n.cls === 'RadioGroup' ||
    n.cls === 'RadioButton' ||
    n.cls === 'CheckBox' ||
    n.cls === 'Switch' ||
    n.cls === 'ImageView';
  let sectionNodes = (container.children || []).filter(c => c.bounds.h > 20);
  for (let depth = 0; depth < 4; depth++) {
    if (
      sectionNodes.length === 1 &&
      sectionNodes[0].cls === 'View' &&
      !sectionNodes[0].desc &&
      !sectionNodes[0].text &&
      (sectionNodes[0].children || []).length > 0
    ) {
      const inner = sectionNodes[0].children.filter(c => c.bounds.h > 20);
      const hasDirectControls = inner.some(isLeafControl);
      if (inner.length > 0 && !hasDirectControls && inner.every(n => n.cls === 'View' && n.children.length > 0)) {
        sectionNodes = inner;
        continue;
      }
    }
    break;
  }
  if (sectionNodes.length === 0) sectionNodes = [container];

  const sections = [];

  for (let sIdx = 0; sIdx < sectionNodes.length; sIdx++) {
    const secNode = sectionNodes[sIdx];
    const rawLabelLines = secNode.desc
      ? secNode.desc.split(/\r?\n/).map(s => s.trim()).filter(Boolean)
      : [];
    const attachedFileRe = /\b[\w.-]+\.(png|jpe?g|webp|gif|pdf|docx?|xlsx?|csv|txt)\b/i;
    const sectionAttachedFileCount = rawLabelLines.filter(l => attachedFileRe.test(l)).length;
    const labelLines = rawLabelLines.filter(l => !attachedFileRe.test(l) && !/^external$/i.test(l));

    const directChildren = secNode.children || [];
    let sectionTitle = '';
    let sectionHeaderNode = null;
    const controls = [];

    // Skip footer action rows (e.g. "Cancel" + "Save & Close" / "Submit" at bottom of a form)
    const isFooterActionRow =
      directChildren.length >= 1 &&
      directChildren.length <= 3 &&
      directChildren.every(
        c =>
          c.cls === 'Button' &&
          /^(cancel|save|save\s*&\s*close|save record|submit|create|update|reset|close|back)$/i.test(
            (c.desc || c.text).trim(),
          ),
      );
    if (isFooterActionRow) continue;

    // Self-clickable collapsed accordion section card (e.g. "Association", "Assignment", "Dates", "Status", "Documents & Notes")
    if (
      secNode.clickable &&
      directChildren.length === 0 &&
      labelLines.length === 1 &&
      secNode.bounds.w > screenSize.width * 0.6 &&
      secNode.bounds.h >= 70 &&
      secNode.bounds.h <= 250 &&
      !/^(cancel|save|save\s+record|save\s*&\s*close|submit|create|delete|update|reset|close|back)$/i.test(labelLines[0])
    ) {
      sections.push({
        sectionKey: `hdr:${labelLines[0]}`,
        title: labelLines[0],
        headerNode: secNode,
        labelLines: [],
        bounds: secNode.bounds,
        isCollapsed: secNode.bounds.y1 > safeTop + 10 && secNode.bounds.y2 < safeBottom - 20,
        controls: [],
        hasHeaderVisible: true,
      });
      continue;
    }

    // Helper: check if a child node is an expandable section header bar
    const isSectionHeader = child => {
      if (!child.clickable || !child.desc || child.cls === 'Button' || child.cls === 'EditText') return false;
      if (child.bounds.w < screenSize.width * 0.6) return false;
      if (/^(yes|no|n\/a|pass|fail|gallery|camera|draw|upload|type|clear)$/i.test(child.desc.trim())) return false;
      // Typically uppercase title or header bar height 80-220px
      const upperRatio =
        (child.desc.replace(/[^A-Z]/g, '').length) / Math.max(1, child.desc.replace(/[^A-Za-z]/g, '').length);
      return upperRatio >= 0.7 || (child.bounds.x1 <= 80 && child.bounds.x2 >= screenSize.width - 80 && child.bounds.h >= 70 && child.bounds.h <= 220);
    };

    // Walk direct children to group paired buttons (Gallery+Camera), thumbnails, radios, inputs, signature, dropdowns
    let i = 0;
    while (i < directChildren.length) {
      const ch = directChildren[i];

      // 1. Section Header
      if (!sectionTitle && isSectionHeader(ch)) {
        sectionTitle = ch.desc.trim();
        sectionHeaderNode = ch;
        i++;
        continue;
      }

      // 2. Signature Widget (explicit desc="Signature" or contains Draw/Upload/Type/Clear buttons)
      const subAll = flattenNodes(ch);
      const hasSigButtons =
        subAll.some(n => n.cls === 'Button' && /^draw$/i.test(n.desc)) &&
        subAll.some(n => n.cls === 'Button' && /^(clear|upload|type)$/i.test(n.desc));
      if (/^signature\b/i.test(ch.desc) || hasSigButtons) {
        const drawBtn = subAll.find(n => n.cls === 'Button' && /^draw$/i.test(n.desc));
        const uploadBtn = subAll.find(n => n.cls === 'Button' && /^upload$/i.test(n.desc));
        const typeBtn = subAll.find(n => n.cls === 'Button' && /^type$/i.test(n.desc));
        const clearBtn = subAll.find(n => n.cls === 'Button' && /^clear$/i.test(n.desc));
        const typeInput = subAll.find(n => n.cls === 'EditText');
        const canvasTop = drawBtn ? drawBtn.bounds.y2 + 12 : ch.bounds.y1 + 80;
        const canvasBottom = clearBtn ? clearBtn.bounds.y1 - 12 : ch.bounds.y2 - 20;
        controls.push({
          type: 'signature',
          node: ch,
          bounds: ch.bounds,
          canvasBounds: {
            x1: ch.bounds.x1 + 20,
            y1: canvasTop,
            x2: ch.bounds.x2 - 20,
            y2: Math.max(canvasTop + 80, canvasBottom),
          },
          drawBtn,
          uploadBtn,
          typeBtn,
          clearBtn,
          typeInput,
          directLabel: ch.desc || 'Signature',
        });
        i++;
        continue;
      }

      // 3. RadioGroup container
      const radioGroup = ch.cls === 'RadioGroup' ? ch : subAll.find(n => n.cls === 'RadioGroup');
      if (radioGroup) {
        const rgNodes = flattenNodes(radioGroup);
        const options = [];
        for (let r = 0; r < rgNodes.length; r++) {
          if (rgNodes[r].cls === 'RadioButton' || rgNodes[r].checkable) {
            const btn = rgNodes[r];
            // Option label is typically the next sibling node on the same horizontal band
            let labelNode = null;
            for (let k = r + 1; k < Math.min(r + 3, rgNodes.length); k++) {
              if ((rgNodes[k].desc || rgNodes[k].text) && Math.abs(rgNodes[k].bounds.cy - btn.bounds.cy) < 90) {
                labelNode = rgNodes[k];
                break;
              }
            }
            options.push({
              button: btn,
              label: labelNode ? (labelNode.desc || labelNode.text).trim() : `Option ${options.length + 1}`,
              labelNode,
              checked: btn.checked,
              bounds: btn.bounds,
            });
          }
        }
        const selectedOption = options.find(o => o.checked) || null;
        controls.push({
          type: 'radio_group',
          node: ch,
          bounds: ch.bounds,
          options,
          selectedValue: selectedOption ? selectedOption.label : '',
          isFilled: Boolean(selectedOption),
        });
        i++;
        continue;
      }

      // 4. Image / Media Upload Block: zero or more thumbnails followed by any row of Gallery / Camera / Files buttons
      const chNestedImgs =
        ch.cls === 'ImageView'
          ? [ch]
          : ch.cls !== 'Button' && ch.cls !== 'EditText' && !ch.desc && ch.bounds.h < 500
            ? flattenNodes(ch).filter(n => n.cls === 'ImageView')
            : [];
      const isUploadActionBtn = n =>
        n.cls === 'Button' && /^(gallery|camera|files|upload photo|add photo|take photo)$/i.test((n.desc || n.text).trim());
      if (
        chNestedImgs.length > 0 ||
        (ch.cls === 'View' && ch.clickable && !ch.desc && !ch.text && ch.bounds.w < 100 && ch.bounds.h < 100) ||
        isUploadActionBtn(ch)
      ) {
        let thumbCount = 0;
        let galleryBtn = null;
        let cameraBtn = null;
        let filesBtn = null;
        let firstBtnCy = null;
        const blockNodes = [];
        let j = i;
        while (j < directChildren.length) {
          const cur = directChildren[j];
          const nestedImgs =
            cur.cls === 'ImageView'
              ? [cur]
              : cur.cls !== 'Button' && cur.cls !== 'EditText' && !cur.desc && cur.bounds.h < 500
                ? flattenNodes(cur).filter(n => n.cls === 'ImageView')
                : [];
          if (cur.cls === 'ImageView' && firstBtnCy === null) {
            thumbCount++;
            blockNodes.push(cur);
            j++;
          } else if (nestedImgs.length > 0 && firstBtnCy === null) {
            thumbCount += nestedImgs.length;
            blockNodes.push(cur);
            j++;
          } else if (
            firstBtnCy === null &&
            cur.cls === 'View' &&
            cur.clickable &&
            !cur.desc &&
            !cur.text &&
            cur.bounds.w < 100 &&
            cur.bounds.h < 100
          ) {
            // Thumbnail delete 'X' overlay button
            blockNodes.push(cur);
            j++;
          } else if (isUploadActionBtn(cur)) {
            if (firstBtnCy !== null && Math.abs(cur.bounds.cy - firstBtnCy) > 85) {
              break; // Next upload row belongs to a different field
            }
            const btnLbl = (cur.desc || cur.text).trim();
            if (/^gallery$/i.test(btnLbl)) {
              if (galleryBtn) break;
              galleryBtn = cur;
            } else if (/^(camera|take photo)$/i.test(btnLbl)) {
              if (cameraBtn) break;
              cameraBtn = cur;
            } else if (/^files$/i.test(btnLbl)) {
              if (filesBtn) break;
              filesBtn = cur;
            } else if (!galleryBtn) {
              galleryBtn = cur;
            }
            if (firstBtnCy === null) firstBtnCy = cur.bounds.cy;
            blockNodes.push(cur);
            j++;
          } else {
            break;
          }
        }
        if (galleryBtn || cameraBtn || filesBtn) {
          // Also count filename-style attached rows below the upload buttons (e.g. "35.png", "doc.pdf" in Documents & Notes)
          const fileExtRe = /\b[\w.-]+\.(png|jpe?g|webp|gif|pdf|docx?|xlsx?|csv|txt)\b/i;
          let trailingAttached = 0;
          for (let k = j; k < directChildren.length; k++) {
            const sib = directChildren[k];
            const sibText = `${sib.desc} ${sib.text}`.trim();
            if (fileExtRe.test(sibText)) trailingAttached++;
          }
          const totalAttached = Math.max(thumbCount, sectionAttachedFileCount, trailingAttached);

          const y1 = Math.min(...blockNodes.map(n => n.bounds.y1));
          const y2 = Math.max(...blockNodes.map(n => n.bounds.y2));
          const x1 = Math.min(...blockNodes.map(n => n.bounds.x1));
          const x2 = Math.max(...blockNodes.map(n => n.bounds.x2));
          controls.push({
            type: galleryBtn || cameraBtn ? 'image_upload' : 'file_upload',
            node: galleryBtn || cameraBtn || filesBtn,
            bounds: { x1, y1, x2, y2, w: x2 - x1, h: y2 - y1, cx: Math.round((x1 + x2) / 2), cy: Math.round((y1 + y2) / 2) },
            galleryBtn,
            cameraBtn,
            filesBtn,
            thumbCount: totalAttached,
            enabled: (galleryBtn || cameraBtn || filesBtn).enabled,
            isFilled: totalAttached > 0,
          });
          i = j;
          continue;
        }
        // Standalone ImageView or thumbnail strip whose Gallery/Camera scrolled off bottom
        if (chNestedImgs.length > 0) {
          i++;
          continue;
        }
      }

      // 4b. Generic File / Document Upload Button (e.g. "Upload File", "Choose File", "Attach File", "Browse")
      if (
        (ch.cls === 'Button' || ch.clickable) &&
        /^(upload file|choose file|attach file|attach document|add file|add attachment|browse|upload document|upload)$/i.test(
          (ch.desc || ch.text).trim(),
        )
      ) {
        const hasExistingAttachment =
          subAll.some(n => /\.(pdf|png|jpe?g|docx?|xlsx?|csv|txt)\b/i.test(`${n.text} ${n.desc}`)) ||
          chNestedImgs.length > 0;
        controls.push({
          type: 'file_upload',
          node: ch,
          bounds: ch.bounds,
          enabled: ch.enabled,
          value: hasExistingAttachment ? 'File already attached' : '',
          isFilled: hasExistingAttachment,
          directLabel: ch.desc || ch.text,
        });
        i++;
        continue;
      }

      // 5. Text Input (EditText)
      if (ch.cls === 'EditText') {
        const cleanText = ch.text.trim();
        const isPlaceholder = isPlaceholderValue(cleanText, ch.hint);
        controls.push({
          type: !ch.enabled ? 'auto_filled' : 'text_input',
          node: ch,
          bounds: ch.bounds,
          enabled: ch.enabled,
          value: isPlaceholder ? '' : cleanText,
          hint: ch.hint,
          isFilled: !isPlaceholder || !ch.enabled,
          focused: ch.focused,
        });
        i++;
        continue;
      }

      // 6. CheckBox or Switch
      if (ch.cls === 'CheckBox' || ch.cls === 'Switch' || (ch.checkable && ch.cls !== 'RadioButton')) {
        controls.push({
          type: 'checkbox',
          node: ch,
          bounds: ch.bounds,
          enabled: ch.enabled,
          checked: ch.checked,
          isFilled: ch.checked || !ch.enabled,
          directLabel: ch.desc || ch.text,
        });
        i++;
        continue;
      }

      // 7. Standalone RadioButton outside RadioGroup
      if (ch.cls === 'RadioButton') {
        // Cluster adjacent RadioButtons
        const options = [];
        let j = i;
        while (j < directChildren.length) {
          const cur = directChildren[j];
          if (cur.cls === 'RadioButton') {
            let lbl = '';
            if (j + 1 < directChildren.length && (directChildren[j + 1].desc || directChildren[j + 1].text)) {
              lbl = (directChildren[j + 1].desc || directChildren[j + 1].text).trim();
              j += 2;
            } else {
              lbl = cur.desc || cur.text || `Option ${options.length + 1}`;
              j++;
            }
            options.push({ button: cur, label: lbl, checked: cur.checked, bounds: cur.bounds });
          } else {
            break;
          }
        }
        const sel = options.find(o => o.checked) || null;
        controls.push({
          type: 'radio_group',
          node: options[0].button,
          bounds: {
            x1: Math.min(...options.map(o => o.bounds.x1)),
            y1: Math.min(...options.map(o => o.bounds.y1)),
            x2: Math.max(...options.map(o => o.bounds.x2)),
            y2: Math.max(...options.map(o => o.bounds.y2)),
          },
          options,
          selectedValue: sel ? sel.label : '',
          isFilled: Boolean(sel),
        });
        i = j;
        continue;
      }

      // 8. Dropdown / Date / Date-Time / Time Picker / Clickable Selector / Nested EditText or CheckBox
      const nestedEdit = subAll.find(n => n.cls === 'EditText');
      if (nestedEdit) {
        const cleanText = nestedEdit.text.trim();
        const isPlaceholder = isPlaceholderValue(cleanText, nestedEdit.hint);
        controls.push({
          type: !nestedEdit.enabled ? 'auto_filled' : 'text_input',
          node: nestedEdit,
          bounds: nestedEdit.bounds,
          enabled: nestedEdit.enabled,
          value: isPlaceholder ? '' : cleanText,
          hint: nestedEdit.hint,
          isFilled: !isPlaceholder || !nestedEdit.enabled,
          directLabel: ch.desc,
        });
        i++;
        continue;
      }

      const nestedCb = subAll.find(n => n.cls === 'CheckBox' || n.cls === 'Switch');
      if (nestedCb) {
        controls.push({
          type: 'checkbox',
          node: nestedCb,
          bounds: nestedCb.bounds,
          enabled: nestedCb.enabled,
          checked: nestedCb.checked,
          isFilled: nestedCb.checked || !nestedCb.enabled,
          directLabel: ch.desc || nestedCb.desc || nestedCb.text,
        });
        i++;
        continue;
      }

      const nestedClickable = ch.clickable ? ch : subAll.find(n => n.clickable && n.bounds.w > 200);
      const displayText = (ch.text || ch.desc || subAll.map(n => n.text || n.desc).filter(Boolean).join(' | ')).trim();

      // 8b. Rich-Text / Multi-line Clickable Editor Box (e.g. "Tap to enter summary...", "Tap to enter note...")
      if (
        ch.clickable &&
        ch.cls === 'View' &&
        ch.bounds.w > 400 &&
        ch.bounds.h >= 160 &&
        ch.bounds.h <= 650 &&
        (/^tap to (enter|type|write|add)/i.test(displayText) ||
          (ch.bounds.h > 260 && displayText.length > 0))
      ) {
        const isPlaceholder = isPlaceholderValue(displayText, ch.hint);
        controls.push({
          type: 'rich_text_input',
          node: ch,
          bounds: ch.bounds,
          enabled: ch.enabled,
          value: isPlaceholder ? '' : displayText,
          isFilled: !isPlaceholder || !ch.enabled,
          directLabel: isPlaceholder ? displayText : '',
        });
        i++;
        continue;
      }

      if (nestedClickable && ch.bounds.w > 250 && ch.bounds.h >= 60 && ch.bounds.h <= 260) {
        const isPlaceholder = isPlaceholderValue(displayText, ch.hint);
        const lines = displayText.split(/\r?\n/).map(l => l.trim()).filter(Boolean);
        const embeddedLabel = lines.length >= 2 ? lines.slice(0, -1).join(' ') : '';
        const valuePart = lines.length >= 2 ? lines[lines.length - 1] : displayText;
        const hintAndText = `${displayText} ${ch.hint} ${ch.desc}`.toLowerCase();
        const isDateTimeField =
          looksLikeDateTimeValue(valuePart) || /\b(date\s*(&|and|\/)\s*time|datetime|mm[-\/]dd[-\/]yyyy\s+hh:mm)\b/.test(hintAndText);
        const isDateField =
          !isDateTimeField && (looksLikeDateValue(valuePart) || /\b(select date|pick date|mm[-\/]dd[-\/]yyyy|yyyy[-\/]mm[-\/]dd|dd[-\/]mm[-\/]yyyy)\b/.test(hintAndText));
        const isTimeField =
          !isDateTimeField && !isDateField && (looksLikeTimeValue(valuePart) || /\b(select time|pick time|hh:mm)\b/.test(hintAndText));

        let detectedType = 'dropdown';
        if (isDateTimeField) detectedType = 'datetime_picker';
        else if (isDateField) detectedType = 'date_picker';
        else if (isTimeField) detectedType = 'time_picker';

        controls.push({
          type: detectedType,
          node: nestedClickable,
          bounds: nestedClickable.bounds,
          enabled: nestedClickable.enabled,
          value: isPlaceholder ? '' : valuePart,
          isFilled: !isPlaceholder || !nestedClickable.enabled,
          directLabel: embeddedLabel || (ch.desc && ch.desc !== displayText ? ch.desc : ''),
        });
        i++;
        continue;
      }

      // 9. Read-only / Auto-filled / Calculated Value (non-clickable View with text, e.g. "0.00", "21.00", "12-25-2026")
      if (!ch.clickable && ch.text.trim()) {
        controls.push({
          type: 'auto_filled',
          node: ch,
          bounds: ch.bounds,
          value: ch.text.trim(),
          isFilled: true,
        });
        i++;
        continue;
      }

      // 9b. Empty focusable read-only Flutter input View (e.g. Due Date / Date-Time picker rendered as focusable View with text="")
      if (
        !ch.clickable &&
        ch.focusable &&
        ch.cls === 'View' &&
        !ch.text.trim() &&
        !ch.desc.trim() &&
        (ch.children || []).length === 0 &&
        ch.bounds.w > 400 &&
        ch.bounds.h >= 80 &&
        ch.bounds.h <= 200
      ) {
        const secCtx = `${sectionTitle} ${labelLines.join(' ')}`.toLowerCase();
        const inferredType = /\b(date\s*(&|and|\/)\s*time|datetime)\b/.test(secCtx)
          ? 'datetime_picker'
          : /\bdate\b/.test(secCtx)
            ? 'date_picker'
            : /\btime\b/.test(secCtx)
              ? 'time_picker'
              : 'dropdown';
        controls.push({
          type: inferredType,
          node: ch,
          bounds: ch.bounds,
          enabled: ch.enabled,
          value: '',
          isFilled: false,
        });
        i++;
        continue;
      }

      // 10. Standalone non-clickable label View (used by forms that emit per-field label nodes)
      if (!ch.clickable && ch.desc.trim() && !ch.text.trim() && ch.bounds.h < 140) {
        controls.push({
          type: 'label_hint',
          node: ch,
          bounds: ch.bounds,
          value: ch.desc.trim(),
        });
        i++;
        continue;
      }

      i++;
    }

    // Attach standalone `label_hint` nodes to the immediately following control
    const finalControls = [];
    let pendingLabel = '';
    for (const c of controls) {
      if (c.type === 'label_hint') {
        pendingLabel = pendingLabel ? `${pendingLabel} - ${c.value}` : c.value;
      } else {
        if (pendingLabel && !c.directLabel) c.directLabel = pendingLabel;
        pendingLabel = '';
        finalControls.push(c);
      }
    }

    // Detect collapsed section: has header bar, height is compact (<= 220px), and 0 controls inside
    const isCollapsed = Boolean(sectionHeaderNode) && finalControls.length === 0 && secNode.bounds.h <= 240 && secNode.bounds.y2 < safeBottom;

    // Derive stable section key even when the section header scrolled off the top
    const sectionKey = labelLines.length
      ? `${labelLines[0]}||${labelLines[labelLines.length - 1]}`
      : sectionTitle || `section_${sIdx}`;

    sections.push({
      sectionKey,
      title: sectionTitle,
      headerNode: sectionHeaderNode,
      labelLines,
      bounds: secNode.bounds,
      isCollapsed,
      controls: finalControls,
      hasHeaderVisible: Boolean(sectionHeaderNode),
    });
  }

  // Detect any visible validation errors or dialogs
  const all = flattenNodes(root);
  const validationErrors = all
    .filter(n => {
      const s = `${n.text} ${n.desc}`.trim();
      return (
        s &&
        n.bounds.y1 >= header.headerBottom &&
        /\b(is required|required field|please enter|please select|please upload|at least \d+ photo|minimum \d+ photo|must be|cannot be empty|invalid|unexpected error|something went wrong|try again later|server error|failed to save|unable to save)\b/i.test(s)
      );
    })
    .map(n => ({ text: (n.text || n.desc).trim(), bounds: n.bounds }));

  const signaturePadBounds = sections
    .flatMap(s => s.controls)
    .filter(c => c.type === 'signature')
    .map(c => c.bounds);

  return {
    header,
    safeTop,
    safeBottom,
    sections,
    validationErrors,
    signaturePadBounds,
  };
}

/**
 * Generates context-aware, relevant test text for any EditText field based on its label and hint.
 * Keeps output ASCII-safe and respects max length limits.
 */
export function generateFieldValue(label, hint = '', sectionTitle = '') {
  const ctx = `${label || ''} ${hint || ''} ${sectionTitle || ''}`.toLowerCase();
  const maxLen = parseMaxLength(hint, label);

  let val;
  if (/\bemail\b/.test(ctx)) {
    val = 'qa.automation@biztraq.com';
  } else if (/\b(phone|mobile|tel|contact number)\b/.test(ctx)) {
    val = '5551234567';
  } else if (/\b(url|website|link)\b/.test(ctx)) {
    val = 'https://biztraqonline.com';
  } else if (/\b(zip|postal)\b/.test(ctx)) {
    val = '77074';
  } else if (/\b(temp|temperature)\b/.test(ctx)) {
    val = '38';
  } else if (/\b(price|cost|amount|total|fee|budget)\b/.test(ctx) && !/caption|note|comment/.test(ctx)) {
    val = '100';
  } else if (/\b(qty|quantity|count|number of|units|gallons)\b/.test(ctx) && !/caption|note|comment/.test(ctx)) {
    val = '5';
  } else if (/\b(type your name|full name|inspector name|manager name|your name|signed by)\b/.test(ctx)) {
    val = 'Support2';
  } else if (/\b(caption)\b/.test(ctx)) {
    val = 'Clean';
  } else if (/\b(note|notes|comments?|remarks?|describe)\b/.test(ctx)) {
    val = 'Good';
  } else if (/\b(date)\b/.test(ctx)) {
    const d = new Date();
    const mm = String(d.getMonth() + 1).padStart(2, '0');
    const dd = String(d.getDate()).padStart(2, '0');
    val = `${mm}-${dd}-${d.getFullYear()}`;
  } else {
    val = 'Checked';
  }

  return val.slice(0, Math.max(8, maxLen)).trim();
}
