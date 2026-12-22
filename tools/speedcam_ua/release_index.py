"""The packs' index as the release asset: with the commit whose packs it describes. release_index.py <commit> <file>"""
import json
import os
import sys

INDEX = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', '..', 'apps', 'speedcam_ua', 'packs', 'index.json')


def main(commit, out):
    index = json.load(open(INDEX, encoding='utf-8'))
    index['commit'] = commit
    with open(out, 'w', encoding='utf-8', newline='\n') as f:
        json.dump(index, f, ensure_ascii=False, indent=1, sort_keys=True)


if __name__ == '__main__':
    main(sys.argv[1], sys.argv[2])
