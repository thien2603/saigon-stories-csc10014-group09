"""Neighborhood meal fixture; preserve source pins and avoid unsupported breakfasts."""
import copy
import importlib.util
import json
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
REVIEW = ROOT / 'data/research/hcm-van-thanh-breakfast.2026-12-14.reviewed.json'
OUTPUT = ROOT / 'data/hcm-van-thanh-restaurants.demo.v1.json'
DAYS = ('mon','tue','wed','thu','fri','sat','sun')
CONFIG = {
    'com-tam-suon-que-371-dien-bien-phu': (['lunch','dinner'],['10:00-21:00'],80000),
    'pho-nha-152-nguyen-van-thuong': (['breakfast','lunch','dinner'],['06:00-14:00','15:00-21:00'],100000),
    'ngoai-6-16-42-nguyen-van-thuong': (['lunch','dinner'],['10:00-21:00'],100000),
}


def read(path):
    return json.loads(path.read_text(encoding='utf-8-sig'))


def build():
    research = read(REVIEW)
    anchor = next(p for p in read(ROOT/'data/hcm-tourism.demo.v1.json')['places'] if p['id']=='khu-du-lich-van-thanh')
    records=[]
    for group in research['groups']:
        for original in group['restaurants']:
            r=copy.deepcopy(original)
            meals,opening,upper=CONFIG[r['id']]
            r['mealTypes']=meals[:]
            location=copy.deepcopy(original['location'])
            if location['lat'] is None:
                location={'lat':round(anchor['lat']+.001,7),'lng':round(anchor['lng']-.0012,7),
                          'sourceUrl':None,'entranceVerified':False,'isSimulated':True}
            r['location']=location
            r['openingHours']={'text':', '.join(opening)+' · T2–CN (lịch thử)',
                               'weekly':{day:opening[:] for day in DAYS},'isSimulated':True,'sourceUrl':None}
            r['cuisineTags']=['Món Việt']
            windows={'breakfast':['06:00-10:00'],'lunch':['11:00-14:00'],'dinner':['17:00-21:00']}
            r['mealService']={'weekly':{d:{m:windows[m][:] for m in meals} for d in DAYS},'isSimulated':True}
            r['visitDuration']={'byMeal':{m:{'min':25 if m=='breakfast' else 45,'recommended':40 if m=='breakfast' else 60,'max':90} for m in meals},'isSimulated':True}
            r['budgetByMeal']={m:{'min':upper-40000,'max':upper,'currency':'VND','unit':'person_per_meal','isSimulated':True} for m in meals}
            r['priceRangePerPerson']={'min':upper-40000,'max':upper,'currency':'VND','unit':'person_per_meal','isSimulated':True,'sourceUrl':None}
            r['menuItems']=[{'name':'Suất ăn gợi ý (bản trải nghiệm)','price':upper-20000,'currency':'VND','unit':'suất',
                             'isSimulated':True,'priceIsSimulated':True,'sourceUrl':None}]
            r['access']={'insideAttraction':False,'requiresAdmission':False,'reentryAllowed':None,'isSimulated':True,'sourceUrl':None}
            r['entryConditions']={'entranceFeePerPerson':0,'reservationRequired':False,'reservationRecommended':False,'isSimulated':True,'sourceUrl':None}
            r['dietaryOptions']={'vegetarianAvailable':False,'isSimulated':True}
            r['allergenInfo']={'status':'unknown','notice':'Cần hỏi quán.'}
            r['sources']=[s for s in r['sources'] if s.get('provenance')!='user_supplied_claim_unverified']
            fields=['openingHours','mealService','visitDuration','budgetByMeal','priceRangePerPerson','menuItems','access','entryConditions','dietaryOptions']
            if meals != original['mealTypes']: fields.append('mealTypes')
            if location.get('isSimulated'): fields.append('location')
            r['demo']={'enabled':True,'badge':'Thông tin tham khảo · chưa xác minh','simulatedFields':fields,'originalFields':copy.deepcopy(original)}
            r['mapLabel']=r['name']+(' · tọa độ dự kiến cho bản trải nghiệm' if location.get('isSimulated') else ' · vị trí tham khảo')
            records.append(r)
    spec=importlib.util.spec_from_file_location('van_thanh_projection',ROOT/'scripts/build_restaurant_demo.py')
    module=importlib.util.module_from_spec(spec);spec.loader.exec_module(module)
    overlay=module.catalog_projection({'restaurants':records,'version':'van-thanh-meals-demo-1.0.0',
                                      'notice':'3 quán bổ sung quanh Văn Thánh, có Phở Nhà làm lựa chọn ăn sáng tham khảo. Lịch tuần/ngân sách là dự kiến; Sườn Que có ghim dự kiến, chưa xác nhận ăn sáng.'})
    for i,p in enumerate(overlay['places'],1):
        original=records[i-1]['demo']['originalFields']
        p['datasetId']=f'demo-van-thanh-restaurant-{i:03d}'
        p['area']=anchor['area'];p['activity']['region']=anchor['activity']['region']
        p['demoKind']='neighborhood_restaurant'
        p['description']='Quán tham khảo quanh Văn Thánh; lịch tuần và ngân sách do ứng dụng đặt để thử xếp lịch. Kiểm tra giờ/giá với quán trước khi đi.'
        p['demo']['originalFields']=original
        p['restaurant']['menuObservations']=original.get('menuObservations',original['menuItems'])
        p['restaurant']['mealEvidence']=original['mealBasis']
        p['verification']={'planningReady':False,'demoPlanningReady':True,'mealStatus':original['verification']['mealStatus']}
    assert len(overlay['places'])==len({p['id'] for p in overlay['places']})==3
    assert sum(p['isSimulatedLocation'] for p in overlay['places'])==1
    assert [p['id'] for p in overlay['places'] if 'breakfast' in p['mealTypes']]==['pho-nha-152-nguyen-van-thuong']
    return overlay


if __name__=='__main__':
    OUTPUT.write_text(json.dumps(build(),ensure_ascii=False,indent=2)+'\n',encoding='utf-8')
    print('Built three neighborhood records: two sourced pins, one synthetic pin, one breakfast option.')
