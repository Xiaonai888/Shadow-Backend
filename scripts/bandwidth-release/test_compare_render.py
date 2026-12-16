import csv
import io
import json
import tempfile
import unittest
import zipfile
from pathlib import Path
from datetime import datetime, timedelta, timezone
from compare_render import load_report, compare, timestamp

class CompareTests(unittest.TestCase):
    def setUp(self):
        self.temp=tempfile.TemporaryDirectory();self.root=Path(self.temp.name)
    def tearDown(self): self.temp.cleanup()
    def report(self,name,days,mb=200,service='srv-test',partial=None):
        rows=[]
        for day in days:
            start=datetime.fromisoformat(day+'T00:00:00+07:00').astimezone(timezone.utc)
            rows.append(dict(date=day,period_start=start.isoformat(),period_end=(start+timedelta(days=1)).isoformat(),full_day='true',render_status='observed_hours',expected_service_hours='24',observed_service_hours='12' if day==partial else '24',total_bytes=str(mb*1000000)))
        out=io.StringIO();writer=csv.DictWriter(out,fieldnames=rows[0].keys());writer.writeheader();writer.writerows(rows)
        p=self.root/name
        with zipfile.ZipFile(p,'w') as z:
            z.writestr('Render.csv',out.getvalue());z.writestr('Coverage.json',json.dumps({'configured_services':[service],'observed_service_ids':[service]}))
        return p
    def test_complete_days(self):
        r=load_report(self.report('a.zip',['2026-12-09','2026-12-10'],partial='2026-12-10'))
        self.assertEqual(len(r['days']),1);self.assertEqual(r['projected_31day_gb'],6.2)
    def test_deploy_overlap_excluded(self):
        r=load_report(self.report('a.zip',['2026-12-16','2026-12-17']),timestamp('2026-12-16T12:00:00+07:00'))
        self.assertEqual(r['days'][0]['date'],'2026-12-17')
    def test_compare(self):
        a=load_report(self.report('a.zip',['2026-12-09']))
        b=load_report(self.report('b.zip',['2026-12-17'],mb=100))
        c=compare(a,b);self.assertEqual(c['reduction_percent'],50);self.assertTrue(c['target_run_rate_met']);self.assertFalse(c['billing_verified']);self.assertFalse(c['at_least_7_consecutive_complete_post_days'])
    def test_inventory_mismatch(self):
        a=load_report(self.report('a.zip',['2026-12-09']));b=load_report(self.report('b.zip',['2026-12-17'],service='srv-other'))
        with self.assertRaises(ValueError): compare(a,b)
    def test_overlap(self):
        a=load_report(self.report('a.zip',['2026-12-09']))
        with self.assertRaises(ValueError): compare(a,a)
    def test_duplicate(self):
        with self.assertRaises(ValueError):load_report(self.report('a.zip',['2026-12-09','2026-12-09']))
    def test_no_complete_days(self):
        with self.assertRaises(ValueError):load_report(self.report('a.zip',['2026-12-09'],partial='2026-12-09'))
    def test_seven_days(self):
        a=load_report(self.report('a.zip',['2026-12-09']));b=load_report(self.report('b.zip',[f'2026-12-{d}' for d in range(17,24)],mb=120))
        self.assertTrue(compare(a,b)['at_least_7_consecutive_complete_post_days'])
if __name__=='__main__':unittest.main()
