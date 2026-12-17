import { escapeHtml, formatVnd } from '../../core/dom.js';
import { fetchRestaurantProfile, saveRestaurantProfile, submitRestaurantReview } from './api.js';

function parseMenuLines(value) {
  return value.split('\n').filter((line) => line.trim()).map((line) => {
    const separator = line.lastIndexOf('|');
    const name = (separator < 0 ? line : line.slice(0, separator)).trim();
    const priceText = separator < 0 ? '' : line.slice(separator + 1).trim();
    if (!name || (priceText && !/^\d+$/.test(priceText))) {
      throw new Error('Mỗi dòng cần tên món và giá nguyên bằng đồng, ví dụ Bún bò | 45000. Có thể để trống giá.');
    }
    const price = priceText ? Number(priceText) : null;
    if (price != null && (!Number.isSafeInteger(price) || price > 10000000)) throw new Error('Giá món phải từ 0 đến 10.000.000 đồng.');
    return { name, price };
  });
}

export function createRestaurantProfileDialog(onUpdated) {
  let dialog;
  let generation = 0;

  function close() {
    generation += 1;
    dialog?.close();
    dialog?.remove();
    dialog = null;
  }

  async function open(restaurant) {
    close();
    const current = generation;
    dialog = document.createElement('dialog');
    dialog.className = 'restaurant-profile-dialog';
    dialog.setAttribute('aria-labelledby', 'restaurant-profile-title');
    dialog.innerHTML = `<div class="restaurant-profile-heading"><div><p class="restaurant-kicker">Thông tin & món ăn</p><h2 id="restaurant-profile-title">${escapeHtml(restaurant.name)}</h2></div><button type="button" class="restaurant-button restaurant-button--outline" data-action="close-profile" aria-label="Đóng thông tin quán">✕</button></div><div data-role="profile-body" role="status">Đang tải thông tin quán…</div>`;
    document.body.append(dialog);
    const previousFocus = document.activeElement;
    const openedDialog = dialog;
    dialog.addEventListener('close', () => {
      if (dialog !== openedDialog) return;
      generation += 1;
      openedDialog.remove();
      dialog = null;
      const card = [...document.querySelectorAll('.restaurant-card')].find((item) => item.dataset.restaurantId === restaurant.id);
      const target = card?.querySelector('[data-action="profile"]')
        ?? document.querySelector('[data-action="restaurant-profile"]')
        ?? (previousFocus?.isConnected ? previousFocus : document.querySelector('main'));
      target?.focus({ preventScroll: true });
    });
    dialog.addEventListener('click', (event) => { if (event.target.closest('[data-action="close-profile"]')) openedDialog.close(); });
    dialog.addEventListener('keydown', (event) => {
      if (event.key !== 'Tab') return;
      const controls = [...openedDialog.querySelectorAll('button:not(:disabled), input:not(:disabled), select:not(:disabled), textarea:not(:disabled), summary, a[href]')]
        .filter((control) => control.getClientRects().length > 0);
      const first = controls[0];
      const last = controls.at(-1);
      if (event.shiftKey && document.activeElement === first) {
        event.preventDefault();
        last?.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first?.focus();
      }
    });
    dialog.showModal();
    dialog.querySelector('[data-action="close-profile"]').focus();
    try {
      const data = await fetchRestaurantProfile(restaurant.id);
      if (current !== generation || !dialog?.open) return;
      let profile = data.profile;
      const body = dialog.querySelector('[data-role="profile-body"]');
      body.removeAttribute('role');
      body.innerHTML = `
        <p class="restaurant-meta">${escapeHtml(restaurant.category)} · Menu, giá và lịch mở cửa được người dùng bổ sung. Hãy xác nhận lại với quán.</p>
        <section aria-labelledby="profile-menu-title"><h3 id="profile-menu-title">Menu đã ghi nhận</h3>
          <ul class="restaurant-profile-menu" data-role="saved-menu">${profile.menu.length ? profile.menu.map((dish) => `<li><span>${escapeHtml(dish.name)}</span><strong>${formatVnd(dish.price)}</strong></li>`).join('') : '<li>Chưa có menu. Bạn có thể bổ sung ở bên dưới.</li>'}</ul>
          <p class="restaurant-meta" data-role="saved-source">${profile.updatedAt ? `Nguồn ${escapeHtml(profile.sourceName)} · Cập nhật ${new Date(profile.updatedAt).toLocaleString('vi-VN')}` : ''}</p>
        </section>
        <details class="restaurant-profile-editor"><summary>Bổ sung menu, giá và giờ mở cửa</summary>
          <form data-role="profile-form" class="restaurant-profile-form">
            <label>Danh sách món<textarea name="menu" rows="5" maxlength="30000" placeholder="Bún bò | 45000&#10;Trà đá | 5000">${escapeHtml(profile.menu.map((dish) => `${dish.name} | ${dish.price ?? ''}`).join('\n'))}</textarea><small>Mỗi dòng gồm tên món | giá bằng đồng. Bỏ trống giá nếu chưa rõ.</small></label>
            <label>Chi phí tham khảo/người (đ)<input name="pricePerPerson" type="number" min="0" max="10000000" step="1000" value="${profile.pricePerPerson ?? ''}" placeholder="Chưa biết"></label>
            <label>Lịch mở cửa theo giờ Việt Nam<input name="openingHours" maxlength="500" value="${escapeHtml(profile.openingHours ?? '')}" placeholder="Mo-Su 06:00-21:00"><small>Hằng ngày 06:00–21:00 nhập Mo-Su 06:00-21:00. Mở cả ngày nhập 24/7.</small></label>
            <label>Nguồn thông tin<input name="sourceName" required maxlength="120" value="${escapeHtml(profile.sourceName)}" placeholder="Menu tại quán, chủ quán cung cấp…"></label>
            <label>Liên kết nguồn (tùy chọn)<input name="sourceUrl" type="url" maxlength="2000" value="${escapeHtml(profile.sourceUrl ?? '')}" placeholder="https://…"></label>
            <p data-role="profile-message" role="status" class="restaurant-meta"></p>
            <button class="restaurant-button" type="submit">Lưu thông tin quán</button>
          </form>
        </details>
        <section aria-labelledby="profile-rating-title"><h3 id="profile-rating-title">Đánh giá trong ứng dụng</h3>
          <p class="restaurant-meta" data-role="rating-summary">${restaurant.rating == null ? 'Chưa có đánh giá.' : `★ ${restaurant.rating} từ ${restaurant.reviewCount} đánh giá`}</p>
          <ul class="restaurant-profile-reviews">${data.reviews.map((review) => `<li><strong>★ ${review.rating}</strong> · ${new Date(review.createdAt).toLocaleDateString('vi-VN')}<p>${escapeHtml(review.text)}</p></li>`).join('')}</ul>
          <form data-role="review-form" class="restaurant-profile-form">
            <label>Điểm đánh giá<select name="rating" required><option value="">Chọn số sao</option>${[5, 4, 3, 2, 1].map((value) => `<option value="${value}">${value} sao</option>`).join('')}</select></label>
            <label>Nhận xét (tùy chọn)<textarea name="text" rows="3" maxlength="1000" placeholder="Chia sẻ trải nghiệm của bạn…"></textarea></label>
            <p data-role="review-message" role="status" class="restaurant-meta"></p>
            <button class="restaurant-button" type="submit">Gửi đánh giá</button>
          </form>
        </section>`;
      const profileForm = body.querySelector('[data-role="profile-form"]');
      const message = (role, text, failed = false) => {
        const output = body.querySelector(`[data-role="${role}"]`);
        output.setAttribute('role', failed ? 'alert' : 'status');
        output.textContent = text;
      };
      const busy = (form, value) => { for (const control of form.elements) control.disabled = value; };
      profileForm.addEventListener('submit', async (event) => {
        event.preventDefault();
        const fields = profileForm.elements;
        let next;
        try {
          next = {
            revision: profile.revision, menu: parseMenuLines(fields.menu.value),
            pricePerPerson: fields.pricePerPerson.value ? Number(fields.pricePerPerson.value) : null,
            openingHours: fields.openingHours.value.trim() || null,
            sourceName: fields.sourceName.value.trim(), sourceUrl: fields.sourceUrl.value.trim() || null,
          };
        } catch (error) { message('profile-message', error.message, true); return; }
        busy(profileForm, true);
        message('profile-message', 'Đang lưu…');
        try {
          const saved = await saveRestaurantProfile(restaurant.id, next);
          if (current !== generation) return;
          profile = saved;
          body.querySelector('[data-role="saved-menu"]').innerHTML = saved.menu.map((dish) => `<li><span>${escapeHtml(dish.name)}</span><strong>${formatVnd(dish.price)}</strong></li>`).join('') || '<li>Chưa có menu.</li>';
          body.querySelector('[data-role="saved-source"]').textContent = `Nguồn ${saved.sourceName} · Cập nhật ${new Date(saved.updatedAt).toLocaleString('vi-VN')}`;
          message('profile-message', 'Đã lưu. Dữ liệu này vẫn cần xác minh với quán.');
          onUpdated(restaurant.id);
        } catch (error) { if (current === generation) message('profile-message', error.message, true); }
        finally { busy(profileForm, false); }
      });
      const reviewForm = body.querySelector('[data-role="review-form"]');
      let reviewRequestId = crypto.randomUUID();
      reviewForm.addEventListener('input', () => { reviewRequestId = crypto.randomUUID(); });
      reviewForm.addEventListener('submit', async (event) => {
        event.preventDefault();
        const review = { requestId: reviewRequestId, rating: Number(reviewForm.elements.rating.value), text: reviewForm.elements.text.value.trim() };
        busy(reviewForm, true);
        message('review-message', 'Đang gửi…');
        try {
          const rating = await submitRestaurantReview(restaurant.id, review);
          if (current !== generation) return;
          body.querySelector('[data-role="rating-summary"]').textContent = `★ ${rating.rating} từ ${rating.reviewCount} đánh giá`;
          const entry = document.createElement('li');
          entry.textContent = `★ ${review.rating} · ${review.text}`;
          body.querySelector('.restaurant-profile-reviews').prepend(entry);
          reviewRequestId = crypto.randomUUID();
          reviewForm.reset();
          message('review-message', 'Đã ghi nhận đánh giá của bạn.');
          onUpdated(restaurant.id);
        } catch (error) { if (current === generation) message('review-message', error.message, true); }
        finally { busy(reviewForm, false); }
      });
    } catch (error) {
      if (current === generation && dialog?.open) {
        const output = dialog.querySelector('[data-role="profile-body"]');
        output.setAttribute('role', 'alert');
        output.textContent = error.message;
      }
    }
  }
  return { open, destroy: close };
}
