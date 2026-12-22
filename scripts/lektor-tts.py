# Bystrzak — pomocnik scripts/lektor.js: synteza Piper (python -I scripts/lektor-tts.py jobs.json [--fonemy]).
# jobs.json: { model, syn: {length_scale, noise_scale, noise_w_scale}, jobs: [{ text, out }] } -> WAV w out.
# --fonemy: zamiast nagrywać wypisuje fonemy espeak-ng każdego tekstu (do sprawdzania, jak czytane są liczby).
# espeak-ng nie znosi długich ścieżek do swoich danych (~160 znaków): wtedy dowiązanie w krótkim katalogu tymczasowym.
import json, os, sys, tempfile, wave
import piper
from piper import PiperVoice, SynthesisConfig

cfg = json.load(open(sys.argv[1], encoding='utf-8'))
fonemy = '--fonemy' in sys.argv[2:]
data = os.path.join(os.path.dirname(piper.__file__), 'espeak-ng-data')
tmp = None
if len(data) > 120:
    tmp = tempfile.mkdtemp(prefix='esp')
    os.symlink(data, os.path.join(tmp, 'd'))
    data = os.path.join(tmp, 'd')
try:
    voice = PiperVoice.load(cfg['model'], espeak_data_dir=data)
    syn = SynthesisConfig(**cfg['syn'])
    for j in cfg['jobs']:
        if fonemy:
            print(j['text'])
            print('  ' + ' | '.join(''.join(s) for s in voice.phonemize(j['text'])))
            continue
        with wave.open(j['out'], 'wb') as w:
            voice.synthesize_wav(j['text'], w, syn_config=syn)
finally:
    if tmp:
        os.unlink(os.path.join(tmp, 'd'))
        os.rmdir(tmp)
if not fonemy:
    print('piper: %d nagrań' % len(cfg['jobs']))
