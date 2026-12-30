import re
p = r"c:\Users\EDY\Desktop\wxgame-base\tools\import_generated_assets.py"
s = open(p, "r", encoding="utf-8").read()
# maps
s = s.replace('        emit(im, os.path.join(args.out_repo_res, "maps", f), os.path.join(args.out_cocos_res, "maps", f))',
'''        emit(
            im,
            os.path.join(args.out_battle, "maps", f),
            os.path.join(args.out_repo_res, "maps", f),
            os.path.join(args.out_cocos_res, "maps", f),
        )''')
# startup
s = s.replace('        emit(im, os.path.join(args.out_repo_res, "startup", f), os.path.join(args.out_cocos_res, "startup", f))',
'''        emit(
            im,
            os.path.join(args.out_battle, "startup", f),
            os.path.join(args.out_repo_res, "startup", f),
            os.path.join(args.out_cocos_res, "startup", f),
        )''')
# ui
s = s.replace('            emit(im, os.path.join(args.out_repo_res, out_rel), os.path.join(args.out_cocos_res, out_rel))',
'''            emit(
                im,
                os.path.join(args.out_battle, out_rel),
                os.path.join(args.out_repo_res, out_rel),
                os.path.join(args.out_cocos_res, out_rel),
            )''')
open(p, "w", encoding="utf-8").write(s)
print("patched")
