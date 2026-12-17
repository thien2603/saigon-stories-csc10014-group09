"""Outlying venue references: retain actual positions, date-specific hours and gaps."""
import copy
import importlib.util
import json
from pathlib import Path

ROOT=Path(__file__).resolve().parents[1]
REVIEW=ROOT/'data/research/hcm-outlying-restaurants.2026-12-14.reviewed.json'
OUTPUT=ROOT/'data/hcm-outlying-restaurants.demo.v1.json'
DAYS=('mon','tue','wed','thu','fri','sat','sun')
UPPER={
    'lau-de-duc-cuong-2-1988-tinh-lo-15':180000,
    'nha-hang-phu-my-2054-tinh-lo-15':200000,
    'nha-hang-truong-lac-ap-phu-hoa':200000,
    'my-hien-quan-ly-hoa-hiep':250000,
}


def read(path):
    return json.loads(path.read_text(encoding='utf-8-sig'))


def minutes(clock):
    h,m=map(int,clock.split(':'))
    assert 0<=h<=24 and 0<=m<60 and (h!=24 or m==0)
    return h*60+m


def slot_clock(n):
    return f'{n//60:02d}:{n%60:02d}'


def build():
    reviewed=read(REVIEW)
    parents={p['id']:p for p in read(ROOT/'data/hcm-tourism.demo.v1.json')['places']}
    records=[]
    windows={'breakfast':(360,600),'lunch':(660,840),'dinner':(1020,1260)}
    for original in reviewed['restaurants']:
        r=copy.deepcopy(original);meals=r['mealTypes'];upper=UPPER.get(r['id'])
        r['cuisineTags']=['Món Việt'];service={}
        for day in DAYS:
            openings=[]
            for slot in r['openingHours']['weekly'][day]:
                a,b=map(minutes,slot.split('-'));assert a<b;openings.append((a,b))
            service[day]={}
            for meal in meals:
                a,b=windows[meal];minimum=25 if meal=='breakfast' else 45
                overlaps=[(max(a,c),min(b,d)) for c,d in openings if min(b,d)-max(a,c)>=minimum]
                service[day][meal]=[f'{slot_clock(c)}-{slot_clock(d)}' for c,d in overlaps]
                assert service[day][meal],(r['id'],day,meal)
        r['mealService']={'weekly':service,'isSimulated':True}
        r['visitDuration']={'byMeal':{m:{'min':25 if m=='breakfast' else 45,'recommended':40 if m=='breakfast' else 60,'max':90} for m in meals},'isSimulated':True}
        r['budgetByMeal']={m:{'min':upper-60000,'max':upper,'currency':'VND','unit':'person_per_meal','isSimulated':True} for m in meals}
        r['priceRangePerPerson']={'min':upper-60000,'max':upper,'currency':'VND','unit':'person_per_meal','isSimulated':True,'sourceUrl':None} if upper else None
        r['menuItems']=[{'name':'Suất ăn gợi ý (bản trải nghiệm)','price':upper-40000,'currency':'VND','unit':'suất','isSimulated':True,'priceIsSimulated':True,'sourceUrl':None}] if upper else []
        r['entryConditions']={'entranceFeePerPerson':0,'reservationRequired':False,'reservationRecommended':bool(upper),'isSimulated':True,'sourceUrl':None}
        r['dietaryOptions']={'vegetarianAvailable':False,'isSimulated':True}
        r['allergenInfo']={'status':'unknown','notice':'Cần hỏi cơ sở.'}
        r['sources']=[s for s in r['sources'] if s.get('provenance')!='user_supplied_claim_unverified']
        r['demo']={'enabled':True,'badge':'Thông tin tham khảo · chưa xác minh',
                   'simulatedFields':['mealService','visitDuration','entryConditions','dietaryOptions']+(['budgetByMeal','priceRangePerPerson','menuItems'] if meals else []),
                   'originalFields':copy.deepcopy(original)}
        r['mapLabel']=r['name']+(' · ngoài phạm vi 3km quanh Vàm Sát' if not r['anchorAssessment']['withinResearchRadius'] else ' · vị trí tham khảo')
        records.append(r)
    spec=importlib.util.spec_from_file_location('outlying_projection',ROOT/'scripts/build_restaurant_demo.py')
    module=importlib.util.module_from_spec(spec);spec.loader.exec_module(module)
    result=module.catalog_projection({'restaurants':records,'version':'outlying-meals-demo-1.0.0',
                                     'notice':'5 hồ sơ ngoại thành có ghim tham khảo đúng nguồn; 2 quán Cần Giờ ngoài phạm vi 3km quanh Vàm Sát, Ngọc Đoan chỉ xem thông tin khi chưa có dữ liệu bữa/giá.'})
    for i,p in enumerate(result['places'],1):
        original=records[i-1]['demo']['originalFields'];assessment=original['anchorAssessment']
        parent=parents[assessment['anchorId']]
        p['datasetId']=f'demo-outlying-restaurant-{i:03d}'
        p['area']=parent['area'];p['activity']['region']=parent['activity']['region'];p['demoKind']='outlying_restaurant'
        p['demo']['originalFields']=original;p['anchorAssessment']=assessment
        p['distanceToAnchorKm']=original['distanceToAnchorKm'];p['distanceBasis']='great_circle'
        p['restaurant']['mealEvidence']=original['mealBasis'];p['restaurant']['menuObservations']=[]
        p['hoursStatus']='user_weekly_claim_reference';p['hours']=original['openingHours']['text']
        p['notes']=f"Cách ghim tham quan {original['distanceToAnchorKm']:.3f} km đường chim bay; chưa phải đường đi thực tế. "
        if not assessment['withinResearchRadius']:
            p['notes']+='Ngoài phạm vi nghiên cứu 3km quanh Vàm Sát; không dịch ghim để ghép vào cụm. '
        p['notes']+='Giờ là snapshot cần hỏi lại cơ sở; khung bữa và chi phí được đặt để thử lịch khi đủ bằng chứng loại bữa. Không phải báo giá hoặc đặt bàn.'
        p['description']='Quán tham khảo tại '+('Củ Chi' if parent['area']=='Củ Chi' else 'An Thới Đông')+'. '+p['notes']
        p['verification']={'planningReady':False,'demoPlanningReady':bool(p['mealTypes'])}
        if not p['mealTypes']:
            p['planningPending']='Chưa có dữ liệu bữa phục vụ và dự toán bữa; chỉ xem thông tin, chưa tự thêm vào lịch.'
            p['cost']=None;p['price']=None
    assert len(result['places'])==len({p['id'] for p in result['places']})==5
    assert not any(p['isSimulatedLocation'] for p in result['places'])
    return result


if __name__=='__main__':
    OUTPUT.write_text(json.dumps(build(),ensure_ascii=False,indent=2)+'\n',encoding='utf-8')
    print('Built five outlying references; four meal fixtures and one browse-only record; no relocated pins.')
