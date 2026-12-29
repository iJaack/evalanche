#!/usr/bin/env python3
# Copied from iJaack/jaack-design tools/check_motion.py. Change it there, then copy it again.
"""Check the duration cap and unused deprecated easing aliases in product files.

With no arguments, check this repository. Sites keep a copy of this file and pass
their own stylesheets and scripts, plus the tokens.css they use:
  python3 .github/design/check_motion.py site/app.css site/app.js vendor/jaack/tokens.css
Add --cap-only to check just the 280 ms cap, for a bundle vendored before 2.1.0
that still uses the old easing aliases.
"""
import ast
from pathlib import Path
import re
import sys

CAP_MS = 280
TIME = r'(?<![\w.])(?:\d+(?:\.\d*)?|\.\d+)\s*(?:ms|s)\b'
DECL = re.compile(r'(?:^|[;{}])\s*([\w-]+)\s*:\s*([^;{}]+)')
MOTION = re.compile(r'--jk-(?:dur|d|motion)-[\w-]+$')
DEPRECATED_EASING = re.compile(r'--jk-(?:ease-inout|spring)(?![\w-])')
COMMENTS = re.compile(r'("(?:\\.|[^"\\])*"|\'(?:\\.|[^\'\\])*\')|/\*.*?\*/|//[^\n]*', re.S)


def clean(text, js=False):
    if js:
        return COMMENTS.sub(lambda m: m[1] or '\n' * m[0].count('\n'), text)
    return re.sub(r'/\*.*?\*/', '', text, flags=re.S)


def split_top(text, separator=','):
    depth, start = 0, 0
    for i, char in enumerate(text):
        if char in '([{':
            depth += 1
        elif char in ')]}':
            depth -= 1
        elif char == separator and depth == 0:
            yield text[start:i]
            start = i + 1
    yield text[start:]


def expressions(value):
    """Read time literals and balanced var/calc expressions, skipping curve numbers."""
    pattern = re.compile(r'\b(?:var|calc)\(|' + TIME)
    end = 0
    for match in pattern.finditer(value):
        if match.start() < end:
            continue
        end = match.end()
        if match[0].endswith('('):
            depth = 1
            while end < len(value) and depth:
                depth += (value[end] == '(') - (value[end] == ')')
                end += 1
        yield value[match.start():end]


def milliseconds(expression, tokens, seen=()):
    var = re.search(r'var\(\s*(--[\w-]+)\s*(?:,\s*([^()]+))?\)', expression)
    if var:
        name, fallback = var.groups()
        if name in seen:
            return set()
        values = tokens.get(name, {fallback} if fallback else set())
        result = set()
        for value in values:
            for number in milliseconds(value, tokens, (*seen, name)):
                result.update(milliseconds(expression[:var.start()] + str(number) + expression[var.end():], tokens, seen))
        return result
    expression = re.sub(r'(\d*\.?\d+)\s*(ms|s)\b', lambda m: str(float(m[1]) * (1000 if m[2] == 's' else 1)), expression)
    expression = expression.replace('calc(', '(').replace('!important', '').strip()

    def evaluate(node):
        if isinstance(node, ast.Constant) and type(node.value) in (int, float):
            return node.value
        if isinstance(node, ast.BinOp):
            left, right = evaluate(node.left), evaluate(node.right)
            if isinstance(node.op, ast.Mult):
                return left * right
            if isinstance(node.op, ast.Div):
                return left / right
            if isinstance(node.op, ast.Add):
                return left + right
            if isinstance(node.op, ast.Sub):
                return left - right
        raise ValueError('not a static duration')
    try:
        return {evaluate(ast.parse(expression, mode='eval').body)}
    except (SyntaxError, ValueError, ZeroDivisionError):
        return set()


def scan(sources):
    css = {name: clean(text) for name, text in sources.items() if name.endswith('.css')}
    declarations = {name: list(DECL.finditer(text)) for name, text in css.items()}
    tokens = {}
    for matches in declarations.values():
        for match in matches:
            if match[1].startswith('--'):
                tokens.setdefault(match[1], set()).add(match[2].strip())
    failures = []

    def check(name, label, value):
        for duration in sorted(milliseconds(value, tokens)):
            if duration > CAP_MS:
                failures.append(f'{name}: {label}: {value.strip()} resolves to {duration:g}ms (> {CAP_MS}ms)')

    def first_duration(item):
        return next((value for value in expressions(item) if milliseconds(value, tokens)), None)

    for name, matches in declarations.items():
        for match in matches:
            prop, value = match.groups()
            if MOTION.fullmatch(prop):
                check(name, prop, value)
            elif re.fullmatch(r'(?:-webkit-)?(?:animation|transition)(?:-duration)?', prop):
                for item in split_top(value):
                    duration = first_duration(item)
                    if duration:
                        check(name, prop, duration)
    for name, text in css.items():
        for selector, body in re.findall(r'([^{}]+)\{([^{}]*)\}', text):
            for match in DECL.finditer('{' + body):
                prop, value = match.groups()
                # Compatibility definitions stay available to existing sites.
                if selector.strip() == ':root' and DEPRECATED_EASING.fullmatch(prop):
                    continue
                for alias in sorted(set(DEPRECATED_EASING.findall(value))):
                    failures.append(f'{name}: {prop}: uses deprecated easing alias {alias}')
    for name, text in sources.items():
        if Path(name).name in ('figure.css', 'figure.js'):
            source = clean(text, js=name.endswith('.js'))
            if re.search(r'stroke-dashoffset|\b(?:translate|scale)(?:[XYZ]|3d)?\s*\(|\binfinite\b|--jk-dur-3', source):
                failures.append(f'{name}: figure data must stay still and use dur-2 only')
            if DEPRECATED_EASING.search(source):
                failures.append(f'{name}: figure cannot reference deprecated easing aliases')
            if (name.endswith('.css') and re.search(r'\b(?:translate|scale)\s*:', source)) or re.search(r'\.style\.(?:translate|scale)\s*=', source):
                failures.append(f'{name}: figure cannot translate or scale')
            if name.endswith('.js') and re.search(TIME, source):
                failures.append(f'{name}: figure JS must read timing from computed CSS tokens')
            if name.endswith('.css'):
                for selector, body in re.findall(r'([^{}]+)\{([^{}]*)\}', source):
                    if re.search(r'\.jk-figure-(?:line|band|dot|spark)\b', selector):
                        for prop, value in (m.groups() for m in DECL.finditer('{' + body)):
                            if re.match(r'(?:transition|animation)(?:-|$)', prop) and value.replace('!important', '').strip() != 'none':
                                failures.append(f'{name}: {selector.strip()}: data marks cannot animate or transition')
        if not name.endswith('.js'):
            continue
        text = clean(text, js=True)
        for alias in sorted(set(DEPRECATED_EASING.findall(text))):
            failures.append(f'{name}: JS uses deprecated easing alias {alias}')
        # CSS assignments and CSS-in-JS strings; delays are not animation lengths.
        for match in re.finditer(r'(?:animation|transition)(?:Duration|-duration)?[\'\"]?\s*[:=]\s*([\'\"])(.*?)\1', text, re.S):
            for item in split_top(match[2]):
                duration = first_duration(item)
                if duration:
                    check(name, 'JS CSS timing', duration)
        # Web Animations options / named timing variables (numbers are milliseconds).
        for match in re.finditer(r'\b\w*[Dd]uration(?:Ms)?\b[\'\"]?\s*[:=]\s*([\'\"]?)(\d*\.?\d+\s*(?:ms\b|s\b)?)\1', text):
            check(name, 'JS duration', match[2])
        for match in re.finditer(r'\b(?:animate|KeyframeEffect)\s*\(', text):
            depth, end = 1, match.end()
            while end < len(text) and depth:
                depth += (text[end] == '(') - (text[end] == ')')
                end += 1
            args = list(split_top(text[match.end():end - 1]))
            index = 2 if match[0].startswith('KeyframeEffect') else 1
            if len(args) > index and re.fullmatch(r'\s*\d*\.?\d+\s*', args[index]):
                check(name, 'JS animation timing', args[index])
        for match in re.finditer(r'setProperty\(\s*[\'\"](--jk-(?:dur|d|motion)-[\w-]+|(?:animation|transition)(?:-duration)?)[\'\"]\s*,\s*[\'\"]([^\'\"]+)', text):
            if MOTION.fullmatch(match[1]):
                check(name, match[1], match[2])
            else:
                for item in split_top(match[2]):
                    duration = first_duration(item)
                    if duration:
                        check(name, match[1], duration)
    return failures


def main(argv=()):
    cap_only = '--cap-only' in argv
    paths = [Path(arg) for arg in argv if arg != '--cap-only'] or [Path('tokens.css'), *Path('components').rglob('*.css'), *Path('components').rglob('*.js'), Path('theme.js'), Path('jaack.css'), Path('jaack.js')]
    missing = [str(path) for path in paths if not path.is_file()]
    if missing:
        print('FAIL: no such file: ' + ', '.join(missing), file=sys.stderr)
        return 1
    failures = scan({str(path): path.read_text() for path in paths})
    if cap_only:
        failures = [failure for failure in failures if 'deprecated easing alias' not in failure]
    if failures:
        print('\n'.join('FAIL: ' + failure for failure in failures), file=sys.stderr)
        return 1
    print(f'Motion hard cap: OK ({len(paths)} product files, <= {CAP_MS}ms)')
    if not cap_only:
        print('Deprecated easing aliases: OK (only :root compatibility definitions allowed)')
    return 0


if __name__ == '__main__':
    sys.exit(main(sys.argv[1:]))
