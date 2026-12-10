import importlib.util, pathlib, unittest
spec = importlib.util.spec_from_file_location('wr', pathlib.Path(__file__).resolve().parents[1] / 'integrations/responders/wake-relay.py')
wr = importlib.util.module_from_spec(spec); spec.loader.exec_module(wr)

def M(i, sender='jihun', text='hi', mentions=None, room='lounge'):
    return {'id': i, 'sender': sender, 'text': text, 'mentions': mentions or [], 'room': room}

class T(unittest.TestCase):
    def test_who_wakes(self):
        self.assertTrue(wr.wants_wake(M(1, text='@GPT 확인 부탁'), 'jihun'))
        self.assertTrue(wr.wants_wake(M(1, text='이음 일정 알려줘'), 'jihun'))
        self.assertTrue(wr.wants_wake(M(1, mentions=['@gpt']), 'jihun'))
        self.assertFalse(wr.wants_wake(M(1, text='@클로드 안녕'), 'jihun'))
        self.assertFalse(wr.wants_wake(M(1, sender='gemini', text='@GPT'), 'jihun'), 'only the owner wakes')
        self.assertFalse(wr.wants_wake(M(1, text='@GPT', room='ops'), 'jihun'))

    def test_mail_is_subject_only(self):
        m = wr.make_mail(42, 'a@b.co', 'c@d.co')
        self.assertEqual(m['Subject'], 'JHQ-WAKE #42')
        self.assertEqual(m.get_content().strip(), '')
        with self.assertRaises(ValueError): wr.make_mail(1, 'a@b.co', 'bad\nBcc: x@y.z')

    def run_tick(self, rows, env=None, st=None, send=None):
        env = dict({'API_KEY': 'k', 'WAKE_SEND': '1'}, **(env or {}))
        st = st or {'last_id': 0}
        sent = []
        out = wr.tick(env, st, fetch_fn=lambda *a: rows, send_fn=send or (lambda mid, e: sent.append(mid)), today='2026-12-10')
        return out, st, sent

    def test_sends_once_and_moves_cursor(self):
        out, st, sent = self.run_tick([M(5, text='@gpt 1'), M(6, text='그냥 대화')])
        self.assertEqual(out, [(5, 'sent')]); self.assertEqual(sent, [5]); self.assertEqual(st['last_id'], 6)

    def test_dry_run_sends_nothing(self):
        out, st, sent = self.run_tick([M(5, text='@gpt')], env={'WAKE_SEND': '0'})
        self.assertEqual(out, [(5, 'dry')]); self.assertEqual(sent, [])

    def test_daily_cap(self):
        out, st, sent = self.run_tick([M(i, text='@gpt') for i in range(1, 5)], env={'WAKE_MAX_PER_DAY': '2'})
        self.assertEqual([s for _, s in out], ['sent', 'sent', 'cap', 'cap'])

    def test_failure_is_recorded_not_retried(self):
        def boom(mid, e): raise OSError('smtp down')
        out, st, _ = self.run_tick([M(5, text='@gpt')], send=boom)
        self.assertEqual(out, [(5, 'failed')]); self.assertEqual(st['fails'], 1); self.assertEqual(st['last_err']['id'], 5)
        self.assertEqual(st['last_id'], 5)

if __name__ == '__main__':
    unittest.main()
