"""Three resort restaurant fixtures; never overwrite pending research coordinates."""
import copy
import importlib.util
import json
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
REVIEW = ROOT / 'data/research/hcm-discovery-additions.2026-12-14.reviewed.json'
OUTPUT = ROOT / 'data/hcm-resort-restaurants.demo.v1.json'
DAYS = ('mon','tue','wed','thu','fri','sat','sun')
CONFIG = {
    'nha-hang-ben-duoc-dia-dao-cu-chi': ('khu-di-tich-lich-su-dia-dao-cu-chi', 100000, 110000, ['07:00-17:00']),
    'nha-hang-vam-sat-ecopark': ('khu-du-lich-sinh-thai-vam-sat', 60000, 180000, ['07:30-17:00']),
    'he-thong-nha-hang-kdl-van-thanh': ('khu-du-lich-van-thanh', 50000, 160000, ['10:00-22:00']),
}


def read(path):
    return json.loads(path.read_text(encoding='utf-8-sig'))


def build():
    research = read(REVIEW)
    parents = {p['id']: p for p in read(ROOT / 'data/hcm-tourism.demo.v1.json')['places']}
    records = []
    for batch in research['batches']:
        for original in batch['restaurants']:
            r = copy.deepcopy(original)
            parent_id, reserve, meal_max, opening = CONFIG[r['id']]
            parent = parents[parent_id]
            r['location'] = {'lat': round(parent['lat']+.00012,7), 'lng':round(parent['lng']+.00012,7),
                             'isSimulated':True,'sourceUrl':None,'entranceVerified':False}
            r['openingHours'] = {'text':', '.join(opening)+' · T2–CN (dùng thử)',
                                 'weekly':{d:opening[:] for d in DAYS},'isSimulated':True,'sourceUrl':None}
            r['cuisineTags'] = ['Món Việt']
            r['mealService'] = {'weekly':{d:{m:['11:00-14:00'] if m=='lunch' else ['17:00-21:00']
                                           for m in r['mealTypes']} for d in DAYS},'isSimulated':True}
            r['visitDuration'] = {'byMeal':{m:{'min':45,'recommended':60,'max':90} for m in r['mealTypes']},'isSimulated':True}
            r['budgetByMeal'] = {m:{'min':meal_max-50000,'max':meal_max,'currency':'VND','unit':'person_per_meal',
                                     'isSimulated':True} for m in r['mealTypes']}
            r['priceRangePerPerson'] = {'min':meal_max-50000,'max':meal_max,'currency':'VND','unit':'person_per_meal','isSimulated':True,'sourceUrl':None}
            # Menu observations remain separate; never price a group seafood tray as one person's meal.
            r['menuItems'] = [{'name':'Suất ăn gợi ý (bản trải nghiệm)','price':meal_max-30000,'currency':'VND','unit':'suất',
                               'isSimulated':True,'priceIsSimulated':True,'sourceUrl':None}]
            r['access'] = {'insideAttraction':True,'requiresAdmission':True,'reentryAllowed':None,
                           'isSimulated':True,'sourceUrl':None,'notice':'Giả định dự trù chi phí vào khu; không xác nhận chính sách thực tế.'}
            r['entryConditions'] = {'entranceFeePerPerson':reserve,'admissionReservePerPerson':reserve,'parentPlaceId':parent_id,
                                    'currency':'VND','reservationRequired':False,'reservationRecommended':True,'isSimulated':True,
                                    'sourceUrl':None,'notice':'Dự trù vào khu khi không có điểm tham quan cha cùng ngày; không phải giá vé được xác nhận.'}
            r['dietaryOptions'] = {'vegetarianAvailable':False,'isSimulated':True}
            r['allergenInfo'] = {'status':'unknown','notice':'Cần hỏi cơ sở.'}
            r['sources'] = [s for s in r['sources'] if s.get('provenance') != 'user_supplied_claim_unverified']
            r['demo'] = {'enabled':True,'badge':'Thông tin tham khảo · chưa xác minh',
                         'simulatedFields':['location','openingHours','mealService','visitDuration','budgetByMeal','priceRangePerPerson','menuItems','access','entryConditions','dietaryOptions'],
                         'originalFields':copy.deepcopy(original)}
            r['mapLabel'] = r['name']+' · tọa độ dự kiến cho bản trải nghiệm'
            records.append(r)
    spec = importlib.util.spec_from_file_location('restaurant_projection_builder', ROOT / 'scripts/build_restaurant_demo.py')
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    overlay = module.catalog_projection({'restaurants':records,'version':'resort-restaurants-demo-1.0.0',
                                          'notice':'3 nhà hàng trong khu có ghim/giá/giờ đặt để thử lịch; chưa có bữa sáng. Chi phí vào khu là dự trù, không phải báo giá.'})
    for i,p in enumerate(overlay['places'],1):
        parent = parents[CONFIG[p['id']][0]]
        p['datasetId'] = f'demo-resort-restaurant-{i:03d}'
        p['area'] = parent['area']; p['activity']['region'] = parent['activity']['region']
        p['demoKind'] = 'resort_restaurant'
        p['description'] = 'Bữa ăn dự kiến tại khu du lịch; giờ, giá và ghim do ứng dụng đặt cho bản trải nghiệm. Cần liên hệ cơ sở trước khi đi.'
        p['demo']['originalFields'] = records[i-1]['demo']['originalFields']
        p['restaurant']['menuObservations'] = records[i-1]['demo']['originalFields']['menuItems']
        p['verification'] = {'planningReady':False,'demoPlanningReady':True}
    assert len(overlay['places']) == len({p['id'] for p in overlay['places']}) == 3
    return overlay


if __name__ == '__main__':
    OUTPUT.write_text(json.dumps(build(),ensure_ascii=False,indent=2)+'\n',encoding='utf-8')
    print('Built three resort restaurant references with explicit planning assumptions.')
