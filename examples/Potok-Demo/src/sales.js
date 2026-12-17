// TODO: Добавить тест на случай, когда не было продаж
export function average(revenue, units) {
  return units === 0 ? 0 : revenue / units
}
