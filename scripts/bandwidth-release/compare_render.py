"""Offline comparison of Shadow compact Render reports; no API calls or credentials."""
import argparse
import csv
import io
import json
import zipfile
from datetime import datetime, timedelta, timezone
from pathlib import Path

ICT = timezone(timedelta(hours=7))
DAY = timedelta(days=1)

def timestamp(value):
    t = datetime.fromisoformat(value.replace('Z', '+00:00'))
    if t.tzinfo is None:
        raise ValueError('Timestamp must include a timezone')
    return t.astimezone(timezone.utc)

def integer(value):
    if value is None or not value.isascii() or not value.isdecimal():
        raise ValueError('Expected nonnegative integer')
    return int(value)

def load_report(path, after=None):
    path = Path(path)
    inventory = None
    if path.suffix.lower() == '.zip':
        with zipfile.ZipFile(path) as archive:
            for name in ('Render.csv', 'Coverage.json'):
                if archive.getinfo(name).file_size > 4_000_000:
                    raise ValueError('Unexpectedly large compact report member')
            text = archive.read('Render.csv').decode('utf-8-sig')
            coverage = json.loads(archive.read('Coverage.json'))
            configured = set(coverage.get('configured_services', []))
            observed = set(coverage.get('observed_service_ids', []))
            if configured and configured == observed:
                inventory = sorted(observed)
    else:
        text = path.read_text(encoding='utf-8-sig')
    rows = list(csv.DictReader(io.StringIO(text)))
    if len(rows) > 35:
        raise ValueError('Expected at most 35 daily rows')
    days, excluded, seen = [], [], set()
    for row in rows:
        day = row['date']
        if day in seen:
            raise ValueError(f'Duplicate date: {day}')
        seen.add(day)
        start, end = timestamp(row['period_start']), timestamp(row['period_end'])
        local = start.astimezone(ICT)
        if (row['full_day'].lower() != 'true' or end-start != DAY or
            local.date().isoformat() != day or any((local.hour,local.minute,local.second,local.microsecond))):
            excluded.append([day,'partial day']); continue
        if after and start < after:
            excluded.append([day,'before/overlapping deployment']); continue
        if row['render_status'] not in ('observed_hours','partial_breakdown'):
            excluded.append([day,'incomplete provider coverage']); continue
        try:
            expected = integer(row['expected_service_hours'])
            observed = integer(row['observed_service_hours'])
            value = integer(row['total_bytes'])
        except ValueError:
            excluded.append([day,'missing counters']); continue
        if expected <= 0 or expected % 24 or observed != expected or (inventory and expected != 24*len(inventory)):
            excluded.append([day,'incomplete service-hours']); continue
        days.append({'date':day,'bytes':value,'services':expected//24})
    days.sort(key=lambda d:d['date'])
    if not days: raise ValueError('No eligible complete measured days')
    average = sum(d['bytes'] for d in days)/len(days)
    return {'days':days,'excluded':excluded,'inventory':inventory,'average_mb_per_day':average/1e6,'projected_31day_gb':average*31/1e9,'below_5gb_run_rate':average*31<5e9,'below_4_5gb_target':average*31<=4.5e9}

def compare(before, after):
    if {d['date'] for d in before['days']} & {d['date'] for d in after['days']}:
        raise ValueError('Before and after dates overlap')
    if before['days'][-1]['date'] >= after['days'][0]['date']:
        raise ValueError('After report must follow baseline')
    if not before['inventory'] or before['inventory'] != after['inventory']:
        raise ValueError('Matching configured/observed service inventory required. Use complete ZIP reports.')
    a,b=before['average_mb_per_day'],after['average_mb_per_day']
    consecutive = all((datetime.fromisoformat(y['date'])-datetime.fromisoformat(x['date'])).days==1 for x,y in zip(after['days'],after['days'][1:]))
    return {'reduction_percent':(1-b/a)*100 if a else None,'average_mb_per_day_saved':a-b,'at_least_7_consecutive_complete_post_days':len(after['days'])>=7 and consecutive,'target_run_rate_met':after['below_4_5gb_target'],'billing_verified':False,'note':'Measured Render traffic only; compare equivalent workload and verify actual billing separately. Inventory is relative to report configuration, not verified account-wide.'}

def main():
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument('before');parser.add_argument('after',nargs='?')
    parser.add_argument('--deployed-at',help='Timezone-aware deployment timestamp; required for after report')
    args=parser.parse_args()
    if args.after and not args.deployed_at: parser.error('--deployed-at is required for a post-deploy report')
    try:
        before=load_report(args.before)
        result={'before':before,'billing_verified':False}
        if args.after:
            deployed=timestamp(args.deployed_at)
            after=load_report(args.after,deployed)
            result.update(after=after,comparison=compare(before,after))
        print(json.dumps(result,indent=2))
    except (OSError,ValueError,KeyError,zipfile.BadZipFile) as error:
        parser.exit(1,f'Comparison unavailable: {error}\n')

if __name__=='__main__': main()
