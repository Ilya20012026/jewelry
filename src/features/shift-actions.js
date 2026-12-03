// Функция для кнопки "Вернуться к работе"
function endLunch() {
  const user = getCurrentUser();
  if (!user) return;
  const today = localDateKey();
  const myShift = (data.shifts || []).find(s => String(s.employee_id) === String(user.id) && s.date === today && s.status === "active");

  if (!myShift) {
    // Если смены нет, просто закрываем модалку без записи
    document.getElementById("lunch_modal").style.display = "none";
    return;
  }

  myShift.lunch_done = true;
  myShift.lunch_end_time = new Date().toLocaleTimeString("ru-RU", { hour: '2-digit', minute: '2-digit' });
  save(true);
  document.getElementById("lunch_modal").style.display = "none";
}

// Функция для кнопки "Понятно" (конец дня)
function acknowledgeEndDay() {
  const user = getCurrentUser();
  if (!user) return;
  const today = localDateKey();
  const myShift = (data.shifts || []).find(s => String(s.employee_id) === String(user.id) && s.date === today && s.status === "active");

  if (!myShift) {
    // Если смены нет, просто закрываем модалку без записи
    document.getElementById("end_day_modal").style.display = "none";
    return;
  }

  myShift.end_day_done = true;
  myShift.end_day_ack_time = new Date().toLocaleTimeString("ru-RU", { hour: '2-digit', minute: '2-digit' });
  save(true);
  document.getElementById("end_day_modal").style.display = "none";

  // Автоматически открываем окно закрытия смены
  if (typeof renderShiftEndModal === 'function') {
     const myShift = (data.shifts || []).find(s => String(s.employee_id) === String(user.id) && s.date === today && s.status === "active");
     if (myShift) {
         renderShiftEndModal(myShift);
         document.getElementById("shift_end_modal").style.display = "flex";
     }
  }
}
