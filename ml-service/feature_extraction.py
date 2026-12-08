# feature_extraction.py: feature code taken from balladeer_dataset.ipynb

import ast, glob, os
import numpy as np
import pandas as pd


GAP_S = 0.10
NOMINAL_S = 279.0
FS = 60.0

def load_gaze(path):
    e = pd.read_csv(path)
    n_raw = len(e)
    e = e.drop(columns=['weight'])
    e = e.dropna()
    e = e.drop_duplicates()
    e = e.sort_values('timeChecked').drop_duplicates('timeChecked')
    e = e.astype({'looked_col': int, 'looked_row': int})
    e = e.rename(columns={'timeChecked': 't', 'looked_col': 'col', 'looked_row': 'row'})
    return e.reset_index(drop=True), n_raw



MIN_VALID_S = 30.0      # a usable recording needs >= 30 s of valid gaze

def quality_features(e):
    dt = e['t'].diff()
    gaps = dt[dt > GAP_S]                  # all gaps longer than 0.10 s
    valid_s = len(e) / FS                  # seconds of valid gaze = samples / 60
    q = {
        'q_n_samples': len(e),
        'q_duration_s': e['t'].max(),
        'q_valid_s': valid_s,
        'q_valid_ratio': min(valid_s / NOMINAL_S, 1.0),
        'q_n_gaps': len(gaps),
        'q_gaps_per_min': len(gaps) / (max(e['t'].max(), 1e-9) / 60),
        'q_gap_total_s': gaps.sum(),
        'q_longest_gap_s': gaps.max() if len(gaps) else 0.0,
        'q_completion': min(e['t'].max() / NOMINAL_S, 1.0),
    }
    # SQI = a(1 - R_loss) + b*C_valid + c*S_stability, equal weights (preliminary)
    r_loss = 1 - q['q_valid_ratio']
    c_valid = q['q_completion']
    s_stab = 1 - min(q['q_longest_gap_s'] / 60.0, 1.0)
    q['q_SQI'] = (1/3) * (1 - r_loss) + (1/3) * c_valid + (1/3) * s_stab
    q['q_usable_gaze'] = int(valid_s >= MIN_VALID_S)
    return q



def entropy(counts):
    p = np.asarray(counts, float); p = p[p > 0] / p.sum()
    return float(-(p * np.log2(p)).sum()) if len(p) else np.nan

def gaze_features(e):
    """Compute gaze features from one participant's cleaned gaze samples
    (columns t, col, row). Re-usable on degraded data for RQ3/RQ4."""
    e = e.sort_values('t').reset_index(drop=True)
    f = {}
    if len(e) < 2:
        return f
    dt = e['t'].diff()
    gap = (dt > GAP_S).fillna(True)
    moved = (e['col'].diff() != 0) | (e['row'].diff() != 0)
    dwell_id = (gap | moved).cumsum()
    d = e.assign(dwell_id=dwell_id).groupby('dwell_id').agg(
        t0=('t', 'first'), t1=('t', 'last'), n=('t', 'size'), col=('col', 'first'), row=('row', 'first'))
    d['dur'] = d['n'] / FS
    d['gap_before'] = gap.groupby(dwell_id).first().values
    valid_min = len(e) / FS / 60

    # --- dwell (how long the child stays on one robot)
    f['et_n_dwells'] = len(d)
    f['et_dwells_per_min'] = len(d) / valid_min
    f['et_dwell_mean_s'] = d['dur'].mean()
    f['et_dwell_median_s'] = d['dur'].median()
    f['et_dwell_sd_s'] = d['dur'].std()
    f['et_dwell_cv'] = d['dur'].std() / d['dur'].mean()
    f['et_dwell_max_s'] = d['dur'].max()
    f['et_short_dwell_ratio'] = (d['dur'] < 0.1).mean()      # glances under 100 ms

    # --- spatial exploration
    cells = d.groupby(['col', 'row'])['dur'].sum()
    f['et_unique_robots'] = len(cells)
    f['et_unique_robots_per_min'] = len(cells) / valid_min
    f['et_revisit_rate'] = 1 - len(cells) / len(d)            # share of dwells on an already-seen robot
    f['et_col_sd'] = e['col'].std()
    f['et_row_sd'] = e['row'].std()
    f['et_col_range'] = e['col'].max() - e['col'].min()
    f['et_row_range'] = e['row'].max() - e['row'].min()
    f['et_spatial_entropy'] = entropy(cells.values)            # gaze-time distribution over robots
    f['et_spatial_entropy_norm'] = f['et_spatial_entropy'] / np.log2(len(cells)) if len(cells) > 1 else 0.0
    f['et_top_robot_share'] = cells.max() / cells.sum()

    # --- transitions between robots (only within continuous tracking, no gap in between)
    dc, dr = d['col'].diff(), d['row'].diff()
    ok = ~d['gap_before'] & dc.notna()
    dist = np.sqrt(dc[ok] ** 2 + dr[ok] ** 2)
    f['et_n_transitions'] = int(ok.sum())
    f['et_transitions_per_min'] = ok.sum() / valid_min
    f['et_trans_dist_mean'] = dist.mean()
    f['et_trans_dist_median'] = dist.median()
    f['et_trans_dist_sd'] = dist.std()
    f['et_scan_irregularity'] = dist.std() / dist.mean() if dist.mean() > 0 else np.nan
    f['et_adjacent_ratio'] = (np.maximum(dc[ok].abs(), dr[ok].abs()) <= 1).mean()  # sequential consistency
    f['et_long_jump_ratio'] = (dist > 5).mean()
    ang = np.arctan2(dr[ok], dc[ok])
    f['et_direction_entropy'] = entropy(np.histogram(ang, bins=8, range=(-np.pi, np.pi))[0])
    # back-and-forth: return to the robot seen two dwells earlier
    back = (d['col'] == d['col'].shift(2)) & (d['row'] == d['row'].shift(2)) & ok & ok.shift(1, fill_value=False)
    f['et_backtrack_ratio'] = back.sum() / max(ok.sum(), 1)

    # --- time course (sustained attention): first vs last quarter of the session
    q = np.clip((e['t'] // (NOMINAL_S / 4)).astype(int) + 1, 1, 4)
    d['block'] = np.clip((d['t0'] // (NOMINAL_S / 4)).astype(int) + 1, 1, 4)
    for b in (1, 4):
        db = d[d['block'] == b]
        vb = (q == b).sum() / FS / 60
        f[f'et_dwell_mean_s_q{b}'] = db['dur'].mean() if len(db) else np.nan
        f[f'et_dwells_per_min_q{b}'] = len(db) / vb if vb > 0 else np.nan
    f['et_dwell_mean_change'] = f['et_dwell_mean_s_q4'] - f['et_dwell_mean_s_q1']
    f['et_dwell_rate_change'] = f['et_dwells_per_min_q4'] - f['et_dwells_per_min_q1']
    return f



SHORT_GAP_S = 0.5    # a short interruption (a quick look away / blink)
LONG_GAP_S  = 2.0    # a long interruption

def interruption_features(e):
    """Interruption features from one participant's cleaned gaze samples (columns t, col, row).
    Re-usable on degraded data, like gaze_features()."""
    e = e.sort_values('t').reset_index(drop=True)
    f = {}
    if len(e) < 2:
        return f
    dt = e['t'].diff()
    is_gap = dt > GAP_S
    gap_len = dt[is_gap]                              # length of each gap (s)
    gap_start = (e['t'] - dt)[is_gap]                 # time the gap started (s)
    rec_min = max(e['t'].max(), 1e-9) / 60            # minutes of recording

    # --- frequency
    f['int_n_gaps'] = int(is_gap.sum())
    f['int_gaps_per_min'] = is_gap.sum() / rec_min

    # --- duration
    f['int_gap_mean_s'] = gap_len.mean() if len(gap_len) else np.nan
    f['int_gap_median_s'] = gap_len.median() if len(gap_len) else np.nan
    f['int_gap_sd_s'] = gap_len.std() if len(gap_len) > 1 else np.nan
    f['int_gap_max_s'] = gap_len.max() if len(gap_len) else 0.0
    f['int_short_gap_ratio'] = (gap_len < SHORT_GAP_S).mean() if len(gap_len) else 0.0
    f['int_long_gap_ratio'] = (gap_len > LONG_GAP_S).mean() if len(gap_len) else 0.0
    f['int_gap_time_share'] = gap_len.sum() / max(e['t'].max(), 1e-9)

    # --- timing: first vs last quarter of the session (by when each gap started)
    q_len = NOMINAL_S / 4
    for b in (1, 4):
        start, end = (b - 1) * q_len, b * q_len
        covered_min = max(min(e['t'].max(), end) - start, 0) / 60      # recorded minutes in this quarter
        n_b = ((gap_start >= start) & (gap_start < end)).sum()
        f[f'int_gaps_per_min_q{b}'] = n_b / covered_min if covered_min > 0 else np.nan
    f['int_gap_rate_change'] = f['int_gaps_per_min_q4'] - f['int_gaps_per_min_q1']
    return f



def parse_tags(path):
    t = pd.read_csv(path)
    ev = []
    for _, row in t.iterrows():
        for e in ast.literal_eval(row['value'])['reactionOrOmission']:
            ev.append({'reacted': e['reacted'] == 'True', 'correct': e['correct'] == 'True',
                       'duplicated': e['duplicated'] == 'True', 'rt': float(e['reactionTime']),
                       'flags': e['flagType'], 'focus': e['focus'] == 'Target',
                       'time': float(e['generalTime'])})
    return pd.DataFrame(ev)

def slackline_features(ev, p):
    f = {}
    first = ev[~ev['duplicated']]                       # first press for each stimulus
    hits = first[first['reacted'] & first['correct']]
    omis = first[~first['reacted']]
    comm = first[first['reacted'] & ~first['correct']]
    presses = ev[ev['reacted']]
    f[f'{p}_hits'] = len(hits)
    f[f'{p}_omissions'] = len(omis)
    f[f'{p}_commissions'] = len(comm)
    f[f'{p}_duplicates'] = int(ev['duplicated'].sum())
    f[f'{p}_omission_rate'] = len(omis) / max(len(hits) + len(omis), 1)
    f[f'{p}_commission_ratio'] = len(comm) / max(len(first[first['reacted']]), 1)
    f[f'{p}_noflag_presses'] = int(presses['flags'].apply(lambda x: x == [-1]).sum())
    rt = hits['rt']
    f[f'{p}_rt_mean'] = rt.mean()
    f[f'{p}_rt_median'] = rt.median()
    f[f'{p}_rt_sd'] = rt.std()
    f[f'{p}_rt_cv'] = rt.std() / rt.mean() if len(rt) > 1 else np.nan
    f[p.replace('beh_', 'et_') + '_focus_ratio'] = presses['focus'].mean() if len(presses) else np.nan
    return f



def robots_behaviour_features(path):
    x = pd.read_csv(path).iloc[0]
    r = {}
    speed = [x[f'velocidadTrabajoBloque{b}'] for b in range(1, 5)]
    om    = [x[f'omisionBloque{b}'] for b in range(1, 5)]
    com   = [x[f'comisionBloque{b}'] for b in range(1, 5)]

    for b in range(4):
        r[f'beh_rb_speed_b{b+1}'] = speed[b]
        r[f'beh_rb_omissions_b{b+1}'] = om[b]
        r[f'beh_rb_commissions_b{b+1}'] = com[b]

    r['beh_rb_speed_mean'] = np.mean(speed)
    r['beh_rb_speed_sd'] = np.std(speed, ddof=1)
    r['beh_rb_speed_slope'] = np.polyfit(range(1, 5), speed, 1)[0]
    r['beh_rb_omissions_total'] = sum(om)
    r['beh_rb_commissions_total'] = sum(com)
    r['beh_rb_omission_slope'] = np.polyfit(range(1, 5), om, 1)[0]
    r['beh_rb_commission_slope'] = np.polyfit(range(1, 5), com, 1)[0]
    bots = ast.literal_eval(x['maxBots'])
    r['beh_rb_maxbots_mean'] = np.mean(bots)
    r['beh_rb_maxbots_max'] = np.max(bots)
    r['beh_rb_maxbots_sd'] = np.std(bots, ddof=1)
    return r



def extract_participant(folder):
    """All features for one participant folder (e.g. .../BALLADEER ADHD DATASET/UB0004)."""
    f = {}
    eye = sorted(glob.glob(os.path.join(folder, 'AttentionRobotsDesktop', '*', '*_EYE_TRACKING_DATA_*.csv')))
    if eye:
        e, _ = load_gaze(eye[0])
        f.update(quality_features(e)); f.update(gaze_features(e)); f.update(interruption_features(e))
    game = sorted(glob.glob(os.path.join(folder, 'AttentionRobotsDesktop', '*', '*_GAME_DATA_*.csv')))
    if game:
        f.update(robots_behaviour_features(game[0]))
    evs = []
    for path in sorted(glob.glob(os.path.join(folder, 'SlacklineLvl*', '*', '*_TAGS_*.csv'))):
        ev = parse_tags(path)
        ev.insert(0, 'level', int(os.path.basename(os.path.dirname(os.path.dirname(path))).replace('SlacklineLvl', '')))
        evs.append(ev)
    if evs:
        ev = pd.concat(evs, ignore_index=True)
        f['sl_n_levels'] = ev['level'].nunique()
        for lvl in (1, 6, 11):
            el = ev[ev['level'] == lvl]
            if len(el):
                f.update(slackline_features(el, f'beh_sl_l{lvl}'))
        f.update(slackline_features(ev, 'beh_sl_all'))
    return f

def to_model_input(feats, age, columns):
    """One-row table in the exact column order a saved model expects (features, then age, age2)."""
    row = dict(feats); row['age'] = age; row['age2'] = age ** 2
    return pd.DataFrame([row]).reindex(columns=columns).astype(float)
