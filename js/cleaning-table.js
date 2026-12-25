/* 清洗后数据表格：展开全部 / 收起（虚拟滚动，避免一次性渲染 63,740 行导致页面卡顿） */
(function () {
  'use strict';

  var button = document.getElementById('cleaning-table-toggle');
  if (!button) return;

  var toolbar = button.closest('.cleaning-table-toolbar');
  var details = toolbar ? toolbar.previousElementSibling : null;
  var wrapper = details ? details.querySelector('.table-responsive') : null;
  var table = details ? details.querySelector('table.cleaning-table') : null;
  var tbody = table ? table.querySelector('tbody') : null;
  var statusEl = document.getElementById('cleaning-table-status');
  if (!toolbar || !wrapper || !table || !tbody) return;

  var total = parseInt(button.getAttribute('data-total'), 10) || 0;
  var baseCount = parseInt(button.getAttribute('data-base'), 10) || tbody.querySelectorAll('tr').length;
  var dataUrl = button.getAttribute('data-src');
  var ROW_HEIGHT = 28;
  var BUFFER_ROWS = 3;

  var cachedRows = null;
  var state = 'collapsed'; // collapsed | loading | expanded | error
  var virtualEl = null;
  var virtualBody = null;
  var virtualWindow = null;
  var visibleStart = -1;
  var visibleEnd = -1;
  var tickScheduled = false;

  function setStatus(text) {
    if (statusEl) statusEl.textContent = text;
  }

  function formatNumber(n) {
    return String(n).replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  }

  function escapeHtml(value) {
    return String(value == null ? '' : value)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  function updateButton() {
    button.disabled = state === 'loading';
    button.setAttribute('aria-expanded', state === 'expanded' ? 'true' : 'false');
    if (state === 'loading') {
      button.textContent = '正在展开，请稍候…';
    } else if (state === 'expanded') {
      button.textContent = '收起，仅显示前 ' + formatNumber(baseCount) + ' 行';
    } else {
      button.textContent = '展开全部 ' + formatNumber(total) + ' 行';
    }
  }

  function buildVirtualTable() {
    if (virtualEl) return;

    var ths = Array.prototype.slice.call(table.querySelectorAll('thead th'));
    var widths = ths.map(function (th) {
      return Math.round(th.getBoundingClientRect().width * 100) / 100;
    });
    var totalWidth = widths.reduce(function (sum, w) { return sum + w; }, 0);
    var headers = ths.map(function (th) { return th.textContent.trim(); });

    virtualEl = document.createElement('div');
    virtualEl.className = 'cleaning-virtual';
    virtualEl.setAttribute('role', 'table');
    virtualEl.setAttribute('aria-label', '清洗后全部 ' + formatNumber(total) + ' 行数据');
    virtualEl.style.setProperty('--cleaning-cols', widths.map(function (w) {
      return ((w / totalWidth) * 100).toFixed(4) + '%';
    }).join(' '));

    var head = document.createElement('div');
    head.className = 'cleaning-virtual-head';
    head.setAttribute('role', 'row');
    head.innerHTML = headers.map(function (h) {
      return '<div role="columnheader">' + escapeHtml(h) + '</div>';
    }).join('');

    virtualBody = document.createElement('div');
    virtualBody.className = 'cleaning-virtual-body';
    virtualBody.setAttribute('role', 'rowgroup');
    virtualBody.style.height = (total * ROW_HEIGHT) + 'px';

    virtualWindow = document.createElement('div');
    virtualWindow.className = 'cleaning-virtual-window';
    virtualWindow.style.top = '0';
    virtualBody.appendChild(virtualWindow);

    virtualEl.appendChild(head);
    virtualEl.appendChild(virtualBody);
    wrapper.appendChild(virtualEl);
  }

  function renderWindow(force) {
    if (state !== 'expanded' || !cachedRows || !virtualWindow) return;

    var scrollTop = Math.max(0, wrapper.scrollTop);
    var visibleCount = Math.ceil(wrapper.clientHeight / ROW_HEIGHT) + BUFFER_ROWS * 2 + 2;
    var start = Math.max(0, Math.floor(scrollTop / ROW_HEIGHT) - BUFFER_ROWS);
    var end = Math.min(cachedRows.length, start + visibleCount);
    if (!force && start === visibleStart && end === visibleEnd) return;
    visibleStart = start;
    visibleEnd = end;

    var html = '';
    for (var i = start; i < end; i++) {
      var row = cachedRows[i];
      html += '<div class="cleaning-virtual-row" role="row">';
      html += '<span role="cell">' + (i + 1) + '</span>';
      for (var c = 0; c < row.length; c++) {
        html += '<span role="cell">' + escapeHtml(row[c]) + '</span>';
      }
      html += '</div>';
    }
    virtualWindow.innerHTML = html;
    virtualWindow.style.transform = 'translateY(' + (start * ROW_HEIGHT) + 'px)';
  }

  function scheduleWindowUpdate() {
    if (tickScheduled) return;
    tickScheduled = true;
    window.requestAnimationFrame(function () {
      tickScheduled = false;
      renderWindow(false);
    });
  }

  wrapper.addEventListener('scroll', function () {
    if (state === 'expanded') scheduleWindowUpdate();
  }, { passive: true });

  window.addEventListener('resize', function () {
    if (state === 'expanded') scheduleWindowUpdate();
  });

  function showExpanded() {
    state = 'expanded';
    buildVirtualTable();
    wrapper.scrollTop = 0;
    wrapper.classList.add('is-expanded');
    visibleStart = -1;
    visibleEnd = -1;
    renderWindow(true);
    setStatus('已展开全部 ' + formatNumber(total) + ' 行，可在表格内滚动查看任意行');
    updateButton();
    window.setTimeout(function () {
      if (state === 'expanded' && wrapper.scrollIntoView) {
        wrapper.scrollIntoView({ behavior: 'smooth', block: 'start' });
      }
    }, 60);
  }

  function fetchRowsOnce(attempt) {
    var controller = new AbortController();
    var timer = setTimeout(function () { controller.abort(); }, 25000);
    var url = attempt > 1 ? dataUrl + '?retry=' + Date.now() : dataUrl;
    return fetch(url, { signal: controller.signal })
      .then(function (res) {
        if (!res.ok) throw new Error('HTTP ' + res.status);
        return res.json();
      })
      .then(function (data) {
        clearTimeout(timer);
        if (!data || !Array.isArray(data.rows)) throw new Error('invalid data');
        return data.rows;
      })
      .catch(function (err) {
        clearTimeout(timer);
        throw err;
      });
  }

  function expand() {
    if (state === 'loading' || state === 'expanded') return;
    if (cachedRows) {
      showExpanded();
      return;
    }

    state = 'loading';
    updateButton();
    setStatus('正在加载全部 ' + formatNumber(total) + ' 行数据…');

    fetchRowsOnce(1)
      .catch(function () {
        setStatus('正在重试加载全部 ' + formatNumber(total) + ' 行数据…');
        return new Promise(function (resolve) { setTimeout(resolve, 600); }).then(function () {
          return fetchRowsOnce(2);
        });
      })
      .then(function (rows) {
        cachedRows = rows;
        showExpanded();
      })
      .catch(function (err) {
        state = 'error';
        wrapper.classList.remove('is-expanded');
        setStatus('完整数据加载失败，请点击上方链接下载 Excel 查看全部 ' + formatNumber(total) + ' 行');
        updateButton();
        if (window.console && console.warn) console.warn('cleaning table expand failed:', err);
      });
  }

  function collapse() {
    if (state !== 'expanded') return;
    state = 'collapsed';
    wrapper.classList.remove('is-expanded');
    wrapper.scrollTop = 0;
    visibleStart = -1;
    visibleEnd = -1;
    if (virtualWindow) virtualWindow.innerHTML = '';
    setStatus('当前显示前 ' + formatNumber(baseCount) + ' 行 / 共 ' + formatNumber(total) + ' 行');
    updateButton();
  }

  button.addEventListener('click', function () {
    if (state === 'expanded') collapse();
    else expand();
  });

  updateButton();
})();