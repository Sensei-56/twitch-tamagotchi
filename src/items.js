// Предметы для осмысленных команд: !покормить пицца, !поиграть мяч, !напоить чай и т.д.
// Предмет задаётся словом после команды (или в конфиге items).

const DEFAULT_ITEMS = {
  feed: [
    { id: 'pizza', name: 'Пицца', aliases: ['пицца', 'pizza', 'пиццу'], deltas: { satiety: 24, hydration: -6, mood: 6, energy: 3 }, text: '{user} угостил(а) {pet} горячей пиццей!' },
    { id: 'sushi', name: 'Суши', aliases: ['суши', 'sushi', 'роллы'], deltas: { satiety: 18, hydration: 2, mood: 10, energy: 2 }, text: '{user} принёс(ла) {pet} свежие суши!' },
    { id: 'burger', name: 'Бургер', aliases: ['бургер', 'burger', 'гамбургер'], deltas: { satiety: 26, hydration: -5, mood: 5, energy: 5 }, text: '{user} вручил(а) {pet} сочный бургер!' },
    { id: 'apple', name: 'Яблоко', aliases: ['яблоко', 'apple', 'фрукт'], deltas: { satiety: 10, hydration: 6, mood: 3, energy: 2 }, text: '{user} дал(а) {pet} хрустящее яблоко.' },
    { id: 'cake', name: 'Тортик', aliases: ['торт', 'тортик', 'cake', 'пирожное'], deltas: { satiety: 16, hydration: -2, mood: 16, energy: 4 }, text: '{user} угостил(а) {pet} кусочком тортика!' }
  ],
  drink: [
    { id: 'tea', name: 'Чай', aliases: ['чай', 'tea'], deltas: { satiety: 2, hydration: 22, mood: 8, energy: 5 }, text: '{user} заварил(а) {pet} ароматный чай.' },
    { id: 'coffee', name: 'Кофе', aliases: ['кофе', 'coffee', 'эспрессо'], deltas: { satiety: -2, hydration: 8, mood: 6, energy: 22 }, text: '{user} налил(а) {pet} бодрящий кофе!' },
    { id: 'juice', name: 'Сок', aliases: ['сок', 'juice', 'морс'], deltas: { satiety: 4, hydration: 24, mood: 6, energy: 4 }, text: '{user} угостил(а) {pet} стаканом сока.' },
    { id: 'milk', name: 'Молоко', aliases: ['молоко', 'milk'], deltas: { satiety: 8, hydration: 18, mood: 4, energy: 6 }, text: '{user} налил(а) {pet} тёплого молока.' }
  ],
  play: [
    { id: 'ball', name: 'Мяч', aliases: ['мяч', 'мячик', 'ball'], deltas: { satiety: -7, hydration: -8, mood: 26, energy: -12 }, text: '{user} погонял(а) с {pet} в мяч!' },
    { id: 'console', name: 'Приставка', aliases: ['приставка', 'консоль', 'игра', 'console'], deltas: { satiety: -4, hydration: -5, mood: 22, energy: -7 }, text: '{user} и {pet} зарубились в приставку!' },
    { id: 'puzzle', name: 'Пазл', aliases: ['пазл', 'puzzle', 'конструктор'], deltas: { satiety: -3, hydration: -4, mood: 18, energy: -5 }, text: '{user} собрал(а) с {pet} пазл!' },
    { id: 'walk', name: 'Прогулка', aliases: ['прогулка', 'гулять', 'walk'], deltas: { satiety: -5, hydration: -6, mood: 20, energy: -8 }, text: '{user} вывел(а) {pet} на прогулку!' }
  ]
};

function normalizeItemName(s) {
  return String(s || '').trim().toLowerCase().replace(/^@/, '');
}

function findItem(action, itemWord, itemsCfg) {
  const list = Array.isArray(itemsCfg?.[action]) && itemsCfg[action].length ? itemsCfg[action] : DEFAULT_ITEMS[action] || [];
  const key = normalizeItemName(itemWord);
  if (!key) return null;
  return list.find((it) => {
    const names = [it.id, it.name, ...(Array.isArray(it.aliases) ? it.aliases : [])].map(normalizeItemName);
    return names.includes(key);
  }) || null;
}

function listItems(action, itemsCfg) {
  const list = Array.isArray(itemsCfg?.[action]) && itemsCfg[action].length ? itemsCfg[action] : DEFAULT_ITEMS[action] || [];
  return list.map((it) => it.name || it.id);
}

module.exports = { DEFAULT_ITEMS, findItem, listItems };