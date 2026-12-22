# Bystrzak — pomocnik scripts/lektor.js: synteza WILGA (lion-ai/wilga, CC BY-NC 4.0), model ładowany raz.
#   python -I scripts/lektor-wilga.py jobs.json            nagrania wsadowe: { voice, opcje, jobs: [{ text, out }] } -> WAV
#   python -I scripts/lektor-wilga.py --serwer VOICE OPCJE  lektor na żywo: na stdin linie JSON { id, text, out },
#                                                            na stdout linie JSON { id, ok, blad? }; pierwsza linia { gotowy }
#   python -I scripts/lektor-wilga.py --tekst jobs.json     wypisz, jak WILGA znormalizuje teksty (liczby na słowa)
# Model: zmienna LEKTOR_WILGA_MODEL = katalog z model.onnx i config.json (obraz Dockera); bez niej cache huggingface_hub.
import json, os, sys, time

import numpy as np
import wilga

REWIZJA = '21dc156d4550354d88b2d47da02da6f18b86a87c'  # model, którym nagrano public/lektor/


def zaladuj():
    katalog = os.environ.get('LEKTOR_WILGA_MODEL')
    watki = int(os.environ.get('LEKTOR_WATKI') or 0) or None
    if katalog:
        return wilga.Wilga('pl', model_dir=katalog, threads=watki)
    return wilga.Wilga('pl', revision=REWIZJA, threads=watki)


def zapisz(tts, tekst, out, voice, opcje):
    """Synteza do WAV z wyrównaną głośnością: RMS fragmentów z mową = opcje['rms'] (niezależnie od długości kwestii;
    jednoprzebiegowy loudnorm w ffmpeg ściszał krótkie kwestie o ~5 dB)."""
    o = dict(opcje)
    cel = o.pop('rms', None)
    audio = tts.speak(tekst, voice=voice, **o)
    if cel:
        mowa = audio[np.abs(audio) > 0.02]
        if mowa.size:
            audio = audio * min(cel / float(np.sqrt(np.mean(mowa ** 2))), 0.99 / float(np.abs(audio).max()))
    wilga.write_wav(out, audio, tts.sample_rate)


def wsad(plik, tylko_tekst):
    cfg = json.load(open(plik, encoding='utf-8'))
    tts = zaladuj()
    t0 = time.time()
    for i, j in enumerate(cfg['jobs']):
        if tylko_tekst:
            print(j['text'])
            print('  -> ' + tts.frontend.normalize(j['text']))
            continue
        zapisz(tts, j['text'], j['out'], cfg['voice'], cfg.get('opcje', {}))
        if (i + 1) % 50 == 0:
            print('wilga: %d/%d (%.0f s)' % (i + 1, len(cfg['jobs']), time.time() - t0), flush=True)
    if not tylko_tekst:
        print('wilga: %d nagrań w %.0f s' % (len(cfg['jobs']), time.time() - t0), flush=True)


def serwer(voice, opcje):
    tts = zaladuj()
    tts.speak('Start.', voice=voice)  # rozgrzewka: pierwsza synteza jest wolniejsza
    out = sys.stdout
    out.write(json.dumps({'gotowy': True}) + '\n')
    out.flush()
    for linia in sys.stdin:
        linia = linia.strip()
        if not linia:
            continue
        try:
            z = json.loads(linia)
        except ValueError:
            continue
        try:
            zapisz(tts, z['text'], z['out'], voice, opcje)
            odp = {'id': z.get('id'), 'ok': True}
        except Exception as e:  # zły tekst nie może zabić procesu
            odp = {'id': z.get('id'), 'ok': False, 'blad': str(e)[:200]}
        out.write(json.dumps(odp) + '\n')
        out.flush()


if __name__ == '__main__':
    a = sys.argv[1:]
    if a and a[0] == '--serwer':
        serwer(a[1], json.loads(a[2]) if len(a) > 2 else {})
    elif a and a[0] == '--tekst':
        wsad(a[1], True)
    else:
        wsad(a[0], False)
