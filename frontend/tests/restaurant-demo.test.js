import test from 'node:test';
import assert from 'node:assert/strict';
import { PLACES } from '../src/travel/data.js';
import { filterPlaces } from '../src/travel/model.js';
import { priceLabel, placeSources, restaurantSection } from '../src/travel/catalog-ui.js';

test('restaurant dish search combines unaccented dish, meal, upper budget and vegetarian filters', () => {
  const matches = filterPlaces(PLACES, {query:'bun bo',meal:'breakfast',maxBudget:100000});
  assert.ok(matches.length > 0);
  assert.ok(matches.every((p)=>p.restaurant.mealTypes.includes('breakfast') && p.restaurant.budgetByMeal.breakfast.max<=100000));
  assert.ok(matches.every((p)=>priceLabel(p,'breakfast').includes('ăn sáng')));
  assert.equal(filterPlaces(PLACES,{meal:'breakfast',maxBudget:1}).length,0);
  assert.ok(filterPlaces(PLACES,{maxBudget:100000}).every((p)=>p.category==='Ẩm thực'));
  assert.ok(filterPlaces(PLACES,{vegetarian:true}).some((p)=>p.id==='hanh-dung-com-chay-man-111-113-au-co'));
  assert.ok(!filterPlaces(PLACES,{meal:'breakfast'}).some((p)=>p.id==='nam-gio-chieu-ky-dong'));
});

test('demo details and synthetic map labels do not present prices or positions as verified', () => {
  const p=PLACES.find((p)=>p.id==='suoi-tien-food-station-120-xa-lo-ha-noi');
  assert.equal(PLACES.filter((p)=>p.isDemo && p.restaurant).length,38);
  assert.equal(PLACES.filter((p)=>p.isSimulatedLocation).length,26);
  assert.match(p.mapLabel,/tọa độ giả lập/);
  assert.match(priceLabel(p),/dự kiến/);
  assert.match(restaurantSection(p),/Ăn sáng/);
  assert.match(placeSources(p),/Nguồn thông tin/);
  assert.doesNotMatch(placeSources(p),/href="null"/);
  assert.doesNotMatch(restaurantSection({...p,restaurant:{...p.restaurant,menuItems:[{name:'<script>bad</script>',price:1,isSimulated:true}]}}),/bad/);
});
