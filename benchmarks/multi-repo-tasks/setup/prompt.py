import sys
c,arm,i=sys.argv[1:]
task=open(f'/home/user/w/sel/{c}/prompt.md').read().strip()
b=f'/home/user/bench/{i}'
hint=''
if arm=='symbolspan':
    repos=[l.split() for l in open(f'/home/user/w/idx/{c}.list')]
    ids=', '.join(f'{p}@{s[:8]}' for p,s in repos)
    hint=f'''
All of these repositories are onboarded to Symbolspan, a shared code graph. Use it before running grep, find or reading files:
- Understand code or trace a flow: from inside a repository's folder, run
    {b}/symbolspan explore "<symbol names or question>"
  One call returns line-numbered source grouped by file (safe to edit from), the call paths between symbols, and what depends on them.
- Ask about another of the repositories from anywhere: add --repo <id>. The ids are: {ids}
- Find every use of something across all the repositories in one call: {b}/symbolspan uses <names...> (up to 10 classes, functions, packages, event names or URL paths).
Treat returned source as already read: do not re-read the same files or re-verify results with grep. Use raw read or grep only for unindexed files (configs, docs) or details the response omitted. The graph shows the code as it was before your changes; read files you have edited directly.
'''
open(f'{b}/prompt.txt','w').write(f'''You are a software engineer. The folder {b}/ws/repos holds several related repositories (repos/<org>/<name>). Carry out the request below by changing the code there. It needs coordinated changes in more than one repository; work out which ones. Other repositories are there for context.

<request>
{task}
</request>
{hint}
How to work:
- Read and edit files under {b}/ws/repos directly.
- Build and test tools and the installed dependencies are only available inside a container that sees the same files and has no internet access. Run commands in it with:
    {b}/sandbox repos/<org>/<name> '<command>'
- Hidden tests will check the behavior in every repository that needs a change. Finish the change in each one and check your work with the tests that can run.

Rules: work only inside {b}. Do not use the web, download anything, or use connectors, memory, skills or other agents. Do not look for the original upstream change, a solution, or test files outside {b}. Do not commit, and do not touch the container in any other way. Your very first command must be: date +%s > {b}/started. Your very last command, when the work is complete, must be: date +%s > {b}/finished. Then reply with the word done and one sentence on what you changed in each repository.
''')
