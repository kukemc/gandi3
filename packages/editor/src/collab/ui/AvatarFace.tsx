/**
 * 头像的内容：有图片就显示图片，图片加载失败或没有图片时显示名字首字。外层的圆形底色由调用方给。
 */
import React, {useEffect, useState} from 'react';

const AvatarFace: React.FC<{avatar: string; name: string}> = ({avatar, name}) => {
    const [broken, setBroken] = useState(false);
    useEffect(() => setBroken(false), [avatar]);
    if (avatar && !broken) {
        return (
            <img
                className="collab-avatar-img"
                src={avatar}
                alt=""
                draggable={false}
                referrerPolicy="no-referrer"
                onError={() => setBroken(true)}
            />
        );
    }
    return <>{Array.from(name.trim())[0] ?? '?'}</>;
};

export default AvatarFace;
