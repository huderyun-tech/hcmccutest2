/* ==========================================================================
   報名表「智能判讀與帶入」
   依欄位上方的標題文字自動掛上規則，不改動各表單原本的欄位結構：
   1. 英文姓名：只接受英文字母、空白、逗號、連字號（護照格式），其他符號不予送出
   2. 輸入生日後自動計算年齡（有「年齡」欄的表單）
   3. 市話一律選填
   4. 戶籍地址旁的「同通訊地址」勾選：自動帶入並同步
   5. 勾選「失業者」→「現職單位」自動寫入「無」
   6. 補助班：匯款人（收款人）Email 必須與報名者 Email 相同，不符不予送出
   ========================================================================== */
(function () {
    'use strict';

    const EN_NAME_RE = /^[A-Za-z]+(?:[ ,\-]+[A-Za-z]+)*[ ,]*$/;     // 例：WANG, XIAO-MING
    const EN_NAME_MSG = '英文姓名只能輸入英文字母（可含空白、逗號、連字號），請依護照拼音填寫，不可有中文、數字或其他符號。';

    const txt = n => (n ? (n.textContent || '').replace(/[\s *＊]+/g, ' ').trim() : '');

    /* 欄位上方的標題文字（往外找第一個直屬的 label） */
    function labelText(el) {
        let node = el.parentElement;
        for (let i = 0; i < 4 && node; i++, node = node.parentElement) {
            const lab = Array.from(node.children).find(c => c.tagName === 'LABEL' && !c.querySelector('input,select,textarea'));
            if (lab) return txt(lab);
        }
        return '';
    }
    function labelNode(el) {
        let node = el.parentElement;
        for (let i = 0; i < 4 && node; i++, node = node.parentElement) {
            const lab = Array.from(node.children).find(c => c.tagName === 'LABEL' && !c.querySelector('input,select,textarea'));
            if (lab) return lab;
        }
        return null;
    }
    const fieldsOf = (form, re, sel) => Array.from(form.querySelectorAll(sel || 'input,select,textarea')).filter(el => re.test(labelText(el)));

    /* ---------- 1. 英文姓名 ---------- */
    function checkEnName(el) {
        const v = el.value.trim();
        el.setCustomValidity(v && !EN_NAME_RE.test(v) ? EN_NAME_MSG : '');
    }
    function setupEnglishName(form) {
        fieldsOf(form, /英文(姓名|名字)/, 'input[type="text"]').forEach(el => {
            el.setAttribute('autocomplete', 'off');
            el.setAttribute('inputmode', 'latin');
            el.addEventListener('input', () => checkEnName(el));
            el.addEventListener('blur', () => { el.value = el.value.replace(/\s+/g, ' ').trim(); checkEnName(el); });
            checkEnName(el);
        });
    }

    /* ---------- 2. 生日 → 年齡 ---------- */
    function calcAge(y, m, d, now) {
        now = now || new Date();
        let age = now.getFullYear() - y;
        if (now.getMonth() + 1 < m || (now.getMonth() + 1 === m && now.getDate() < d)) age--;
        return age;
    }
    function setupAge(form) {
        const ageEls = fieldsOf(form, /年齡/, 'input');
        if (!ageEls.length) return;
        const ys = Array.from(form.querySelectorAll('select[id$="Year"]'));
        ys.forEach(y => {
            const base = y.id.slice(0, -4);
            const m = form.querySelector('#' + CSS.escape(base) + 'Month'), d = form.querySelector('#' + CSS.escape(base) + 'Day');
            if (!m || !d) return;
            const upd = () => {
                const yy = +y.value, mm = +m.value, dd = +d.value;
                const age = ageEls[0];
                if (yy && mm && dd) {
                    const a = calcAge(yy, mm, dd);
                    age.value = a >= 0 && a < 130 ? String(a) : '';
                } else age.value = '';
            };
            [y, m, d].forEach(s => s.addEventListener('change', upd));
        });
        ageEls.forEach(a => { a.readOnly = true; a.classList.add('bg-slate-100'); a.placeholder = '選擇生日後自動計算'; a.setAttribute('tabindex', '-1'); });
    }

    /* ---------- 3. 市話選填 ---------- */
    function setupLandline(form) {
        fieldsOf(form, /市話/).forEach(el => { el.required = false; });
        form.querySelectorAll('label').forEach(l => {
            if (/市話/.test(l.textContent)) l.querySelectorAll('.text-red-500').forEach(s => { if (/^\s*\*\s*$/.test(s.textContent)) s.remove(); });
        });
    }

    /* ---------- 4. 戶籍地址「同通訊地址」 ---------- */
    function mailingParts(form) {
        const lab = Array.from(form.querySelectorAll('label')).find(l => /通訊地址/.test(l.textContent) && !l.querySelector('input'));
        if (!lab) return null;
        const box = lab.parentElement;
        const sels = Array.from(box.querySelectorAll('select')), street = box.querySelector('input[type="text"]');
        return street ? { sels, street } : null;
    }
    function mailingText(p) {
        const parts = p.sels.map(s => (s.value && s.value !== '其他') ? (s.options[s.selectedIndex].textContent || '').trim() : '').filter(Boolean);
        const st = p.street.value.trim();
        return st ? parts.join('') + st : '';
    }
    function setupSameAddress(form) {
        const p = mailingParts(form);
        if (!p) return;
        fieldsOf(form, /戶籍地址/, 'input[type="text"]').forEach(inp => {
            if (inp.dataset.sameInit) return;
            inp.dataset.sameInit = '1';
            const wrap = document.createElement('label');
            wrap.className = 'inline-flex items-center cursor-pointer text-sm text-slate-700 mt-1.5';
            wrap.innerHTML = '<input type="checkbox" data-reg-skip class="mr-1.5 accent-[#d96b43]"> 同上（與通訊地址相同）';
            const cb = wrap.querySelector('input');
            inp.insertAdjacentElement('afterend', wrap);
            let synced = '';
            const sync = () => {
                if (!cb.checked) return;
                synced = mailingText(p);
                inp.value = synced;
                inp.readOnly = true;
                inp.classList.add('bg-slate-100');
            };
            cb.addEventListener('change', () => {
                if (cb.checked) {
                    if (!mailingText(p)) { alert('請先填寫上方的通訊地址（縣市、區域與街道門牌），再勾選「同上」。'); cb.checked = false; return; }
                    sync();
                } else {
                    inp.readOnly = false; inp.classList.remove('bg-slate-100');
                    if (inp.value === synced) inp.value = '';
                    synced = '';
                }
            });
            p.sels.forEach(s => s.addEventListener('change', sync));
            p.street.addEventListener('input', sync);
        });
    }

    /* ---------- 5. 失業者 → 現職單位「無」 ---------- */
    function setupUnemployed(form) {
        const radios = Array.from(form.querySelectorAll('input[type="radio"][value="unemployed"]'));
        if (!radios.length) return;
        const units = fieldsOf(form, /現職單位/, 'input[type="text"]');
        if (!units.length) return;
        const unit = units[0];
        const apply = () => {
            const on = radios.some(r => r.checked);
            if (on) { unit.value = '無'; unit.readOnly = true; unit.classList.add('bg-slate-100'); }
            else {
                if (unit.readOnly) { unit.readOnly = false; unit.classList.remove('bg-slate-100'); if (unit.value === '無') unit.value = ''; }
            }
        };
        const name = radios[0].name;
        // 就業現況：失業者只能選「無」那一組（家管／退休），在職者只能選「有工作」那一組
        const noneG = Array.from(form.querySelectorAll('input[type="radio"][name$="_job_none"]'));
        const yesG = Array.from(form.querySelectorAll('input[type="radio"][name$="_job_yes"]'));
        const empR = Array.from(form.querySelectorAll('input[type="radio"][value="employed"][name="' + name + '"]'));
        const setGroup = (g, on) => {
            g.forEach((r, i) => {
                r.disabled = !on; r.required = on && i === 0;
                if (!on) r.checked = false;
                const box = r.closest('label'); if (box) box.style.opacity = on ? '' : '0.4';
                box && box.querySelectorAll('input[type="text"]').forEach(t => { t.disabled = !on; if (!on) t.value = ''; });
            });
        };
        const jobs = () => {
            const un = radios.some(r => r.checked), em = empR.some(r => r.checked);
            if (!un && !em) { setGroup(noneG, true); setGroup(yesG, true); noneG.concat(yesG).forEach(r => { r.required = false; }); return; }
            setGroup(noneG, un); setGroup(yesG, em);
        };
        form.querySelectorAll('input[type="radio"][name="' + name + '"]').forEach(r => r.addEventListener('change', () => { apply(); jobs(); }));
        apply(); jobs();
    }

    /* ---------- 6. 匯款人（收款人）身分必須是報名者本人：Email、身分證字號都要相同 ---------- */
    function payeePairs(form) {
        const payeeMail = fieldsOf(form, /(收款人|匯款人|退款人).*Email/i, 'input[type="email"]')[0];
        const ownMail = fieldsOf(form, /^\s*E-?mail\s*$/i, 'input[type="email"]')[0];
        const payeeId = fieldsOf(form, /^身分證字號（/, 'input[type="text"]')[0];
        const ownId = fieldsOf(form, /^身分證字號$/, 'input[type="text"]')[0];
        const out = [];
        if (payeeMail && ownMail && payeeMail !== ownMail) out.push({ own: ownMail, payee: payeeMail, msg: '匯款人（收款人）Email 必須與報名者本人 Email 相同。', up: false });
        if (payeeId && ownId && payeeId !== ownId) out.push({ own: ownId, payee: payeeId, msg: '收款人身分證字號必須與報名者本人相同（限本人帳戶）。', up: true });
        return out;
    }
    const norm = (v, up) => { v = String(v || '').trim(); return up ? v.toUpperCase() : v.toLowerCase(); };
    function checkPair(pr) {
        const a = norm(pr.own.value, pr.up), b = norm(pr.payee.value, pr.up);
        pr.payee.setCustomValidity(a && b && a !== b ? pr.msg : '');
    }
    function setupEmailMatch(form) {
        const pairs = payeePairs(form);
        if (!pairs.length) return;
        pairs.forEach(pr => {
            const run = () => checkPair(pr);
            pr.own.addEventListener('input', run); pr.payee.addEventListener('input', run);
            pr.own.addEventListener('change', run); pr.payee.addEventListener('change', run);
            if (pr.own.type === 'email') { pr.own.required = true; }       // 報名者 Email 必填，才能核對
        });
        form.addEventListener('submit', ev => {                    // 送出前最後一關（比原本的送出程式早執行）
            const bad = pairs.find(pr => {
                checkPair(pr);
                const a = norm(pr.own.value, pr.up), b = norm(pr.payee.value, pr.up);
                return a && b && a !== b;
            });
            if (bad) {
                ev.preventDefault(); ev.stopImmediatePropagation();
                alert(bad.msg + '\n\n請確認匯款人資料後重新填寫。');
                bad.payee.focus();
            }
        }, true);
    }

    /* 英文姓名／Email 的把關也放在送出事件上（避免被其他程式略過） */
    function setupSubmitGuard(form) {
        form.addEventListener('submit', ev => {
            const bad = fieldsOf(form, /英文(姓名|名字)/, 'input[type="text"]').find(el => { checkEnName(el); return !el.validity.valid; });
            if (bad) {
                ev.preventDefault(); ev.stopImmediatePropagation();
                alert(EN_NAME_MSG); bad.focus();
            }
        }, true);
    }

    function init(root) {
        (root || document).querySelectorAll('form').forEach(form => {
            if (form.dataset.smartInit) return;
            form.dataset.smartInit = '1';
            try {
                setupEnglishName(form); setupAge(form); setupLandline(form);
                setupSameAddress(form); setupUnemployed(form);
                setupEmailMatch(form); setupSubmitGuard(form);
            } catch (e) { console.error('[智能判讀] 初始化失敗', form.id, e); }
        });
    }

    window.SmartForm = { init, EN_NAME_RE, calcAge };
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', () => init());
    else init();
})();
