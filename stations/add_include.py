"""Add the stations include before the "location ... stream" line of the main mix."""
import re
import sys

path = sys.argv[1]
text = open(path).read()
m = re.search(r"^([ \t]*)location\b[^\n{]*stream", text, re.M)
if not m:
    sys.exit(f"{path}: no stream location found, nothing was changed")
open(path, "w").write(f"{text[:m.start()]}{m[1]}include /etc/nginx/snippets/macka-stations.conf;\n\n{text[m.start():]}")
