/**
 * Which Wikipedia editions are a place's own: those of the place's main languages, picked by hand, English left out, as annai always reads it. A grid of
 * languages, never of countries: near a border it holds both sides', and where Natural Earth lists a place as claimed by more than one side every
 * side's, or none where nobody lives.
 *
 * Written by scripts/place-editions.mjs from Natural Earth's provinces and disputed areas (public domain) and the judgements in
 * scripts/place-editions.tsv: change those and run it again, never this file.
 */
/** The sets of editions a cell can have. */
const SETS = 'ru fr es pt id ar ar,fr zh ru,sah ja es,pt no es,qu kk,ru mi tl fr,sw mn,zh hi my it sw fa fr,mg fr,pt sv vi ar,so ay,es,qu ru,zh ug,zh ay,es,pt,qu kv,ru mn my,th tn am ar,fr,zgh de fj,hif fr,ln no,sv th af,tn ur bo,zh dv fi,ru ko am,ar es,gn es,pt,qu fa,ps fi fi,sv hi,ur id,ms ms ru,uk tk am,ar,so am,so ar,fa el el,tr fa,ps,ur fr,ha fr,ln,sw fr,nl ha kk,ru,ug,zh lo,vi mn,ug,zh my,zh nl pt,sn sn tr uk zu ca,es es,gn,pt kaa,kk,ru,uz ml mn,ru mn,ru,tyv mn,ru,zh sd,ur af ar,he ar,so,sw ba,ru be,ru bo,hi,zh bo,ne,zh fr,pt,sw ga hi,or kaa,uz kn ko,zh lo,th mr ms,tl,vi,zh nn,no pl ro ro,uk ru,tyv si,ta ta vi,zh av,lez,ru ay,es,gn,qu az bn bs,hr,sr da da,sv de,fr fa,tk fa,ur fi,no,se fr,it fr,yo hi,ne ig is ja,ru kaa,tk,uz kk,ru,uz km,th km,vi ms,tl no,se te te,ur uz yo am,sw ar,ckb ar,ckb,fa ar,tr az,fa ba,ru,tt bg,ro bn,hi bn,my bs,hr,sq,sr crh,ru,uk cs,de cy de,nl de,pl es,eu es,fr es,gl et fa,ps,tg fa,ps,tk fr,ht gd gu hi,ks,ur hi,mr hi,pa hi,sd,ur hu,ro,sr id,pt,tet kk,ru,tk km kn,mr kn,te kn,te,ur lo ml,ta mni,my nso nso,tn or or,te ro,ru,uk tk,uz ab,ka,ru am,ar,fr am,ar,fr,so am,ar,so,sw am,so,sw ar,ckb,fa,tr ar,fr,ha as,hi,zh av,ce,lez,ru ay,es,gn,pt,qu az,fa,hy ba,ru,tt,udm be,lt,ru be,lv,ru be,ru,uk bg bg,ro,sr bg,tr bn,or bo,dz,zh bo,hi,ug,zh bo,hi,ur,zh bo,ug,zh bs,hr,hu,sr cs,de,pl cv,myv,ru da,de de,fr,it de,fy,nl de,it de,it,rm el,mk,sq es,eu,fr es,fr,ht es,gl,pt es,nl et,lv et,ru fi,no,sv fo fr,rw,sw fy,nl gag,ro,ru,uk gu,hi gu,hi,mr gu,hi,ur gu,mr gu,sd,ur ha,yo hi,pa,ur hi,ug,ur,zh hr hu hu,ro hu,sk hu,sr ka,krc,os,ru kk,ky,ru km,lo kn,ml,ta kn,ta kn,ta,te ky,ru,tg ky,ru,tg,uz ky,ru,ug,zh ky,ru,uz lt,lv lv mhr,ru mk,sq,sr mr,te,ur ms,th myv,ru ne nl,pt nso,pt pa,ur pl,uk pt,sw pt,tet pt,tn ru,tt ru,tt,udm ru,udm ta,te tg tg,ug,zh tg,uz ab,ka,krc,ru ar,ckb,tr ar,es,fr,zgh ar,fr,it ar,fr,kab ar,fr,so as as,bn as,bn,dz as,bn,mni as,bo,dz,hi,zh as,dz as,dz,hi,zh as,hi,my as,hi,my,zh as,mni as,mni,my av,az,ka,lez,ru av,az,lez,ru av,ce,ka,lez,ru az,fa,hy,tr az,hy az,hy,ka az,hy,ka,os,ru ba,kk,ru ba,ru,udm be,lt,lv,ru be,lt,pl,ru be,pl,ru be,pl,ru,uk bg,el bg,el,mk,sq bg,el,tr bg,mk,sq,sr bn,bo,dz,ne,zh bn,bo,ne,zh bn,dz,hi,ne bn,hi,ne bn,hi,or bo,dz,hi,zh bo,hi,my,zh bo,hi,ne,zh bo,hi,ug,ur,zh bo,my,zh bs,hr,mk,sq,sr bs,hr,sl,sr ca,es,fr ce,krc,os,ru cs cs,de,hu,sk cs,de,sk cs,pl cs,pl,sk cv,mhr,ru cv,mhr,ru,tt cv,ru,tt da,ga,gd,is da,pl de,fr,it,rm de,fr,lb de,fr,lb,nl de,fr,nl de,hr,hu,sl de,hr,sl de,hu de,hu,sk de,it,sl de,sl el,sq es,nl,pap es,nl,pt et,fi,sv et,lv,ru fa,hi,ps,tg,ug,ur,zh fa,hi,ps,tg,ur fa,hi,ps,ug,ur,zh fa,hi,ps,ur fa,ps,tg,ur fa,ps,tg,uz fa,ps,tk,uz fa,tr fi,no,ru,se fi,no,se,sv fi,ru,sv fr,ig fr,ln,pt fr,nl,pt gom,kn gom,kn,mr gom,mr gu,hi,sd,ur gv hi,ks,pa,ur hi,mr,te,ur hi,my,zh hi,or,te hi,or,te,ur hi,te,ur hi,ug,zh hi,zh hr,hu hr,hu,sr hr,it hr,it,sl hu,pl,ro,sk,uk hu,ro,uk hy,ka,tr hy,tr id,ms,ta,zh id,ms,tl it,mt ja,ko ja,zh ka ka,os,ru ka,tr kaa,kk,ru,tk,uz kk,ky,ru,tg,uz kk,ky,ru,ug,zh kk,ky,ru,uz kk,mn,ru,ug,zh kk,ru,tg,uz km,lo,th km,lo,vi kn,ml kn,mr,te,ur ko,ru,zh krc,ru ky,ru ky,ru,tg,ug,zh ky,ru,ug,uz,zh lo,my,th lo,my,zh lo,th,vi lo,vi,zh lo,zh lt lt,pl lt,pl,ru lt,ru mhr,ru,tt mt nl,pap no,ru,se nso,pt,sn nso,sn nso,tn,zu nso,zu pa pl,ru pl,sk pl,sk,uk pt,zh,zh-yue pt,zu rw,sw sn,tn sq sq,sr tl,zh tn,zu zh,zh-yue'.split(' ');
/**
 * A line for each degree of latitude, from the north pole; in it, from 180° west, runs of cells one degree wide: a set by its letters (a to z, then
 * Aa to Zz) or "-" for none, then how many cells when more than one. What follows a line's last run has none.
 */
const ROWS = `







-230a-3a12-23a3-a4
-196l12-3l3-2a-7a22-12a3-9a10
-190l18-2l-19a2-6a2-16a2-12a15
-190l14-2l5-62a-a13
-193l6-l5-42a-20a2-a2-2a2-2a9-48i
-195l3-6l2-34a10-18a-3a22-23i6-5i2-2i
-235a12-14a3-2a28-21i16
-198l2-34a7-18a-2a29i3-i2-18i9-3i4
-233a6-10a3-2a3-a32i11-i8-5i2-2i5
-231a6-11a5-a36i20-9i11
a3-a-166l2-30Ee6-22a6-9a45i42-i5-19a2
a2-168l2-26l3Ee6DsEe4-21a8-5a43i54-5a-a2-6a2
-195l5HnDs2Ee2Ds3Mo2Oya6-11a3-3a-3a48i57a17
a4-188l5Ap3HnBcMp2Ds2Bb2Av2a11-2a4-a15Ag3a40i57a17
a8-184l4Ap2z5BcBb5Av2a11-a8Ag3a5AgaAg6a38i54a21
a11-145Dx10-26l2Ap3z6Bc2Bb4Ava19Ag17a39i54a21
a12-143Dx12-24l3Apz9BcBb4Av2a7-a9Ag15a42i50ai2a22
-4a4-147Dx12-22l3Ap3z7-Bb6Av2a14Ag16a44i48a27
-157Dx7-23Da3lAp2z8Bc3Bb5Av3a13Ag15a48i41a31
-101b7-64Ho2-10Da6l2Apz6-2Bc2Bb7Av2a15Ag13a49i37a34
-101b10-62Ho-10Da5l3Apz5-3Bc3Bb4Av3a17Ag12a49i32ai3a30
-101b10-3b2-68Da5l3Apz8Bc5MqAv2a19Ag8a53i30a18-2a14
-101b11-2b2-69Da3l3Ap2z8-Me3Fb2Hm2a19Ag4a57i6a2i22a17-3a8-3a
-101b16-55Ff2-11l6Apz8-Fb3Hl2FbHma23Jg4a54i2aia5i15a10-7a3-4a8
-102b15-49Lp-4Ff3-12l2Dn3Doz8-Hl6Mfa19Ir3aJg4a64i14a8-15a8
-103b14-55Ff-15Dn4Doz4-z-IqIp5IqGo2Coa15IrLm2Ov3Jf2GmKkCn5a59i13a7-16a9
-101b16-54Cs3-14HbDn3DozDoDn-4Ou3Or2IpKlGoCo4a13Ha2Ln2Je2Jf2GmEoCn5a8n3a53i7a8-16a8-2a2
-100b17-52Cs4-2My-11AmHb5AmExLqDb3Pe3OtOsGn3Co5a10Iv4HaLo2Je4EoCn6an13an2a64-a2-11a8-3a3
-100b14-55Cs4-2Ev3-6Hq2HdEwAm6ExDb8KmGnCo8a9Iv4a7EoCn6n19a15De6a20Ci2Ad4a18-11a6
-101b16-5b-46Cs3-2Ev4-6BwHqHdEwAm6ExDb8KnCo6Gp2Bg3a20Cn4an20a10Dea2De5Ch2a20Cir2h2Ad2a17-12a3
-100b23-46Cs2-3Ev4-3bBqBw2Ew2Am7Gz2Db7KoGp7Ca3Bg2a13n6aKj3n23ana4De9Ch2Cg4a16Ci2r5Cia17-12a3
-100b22-59bBq2LuLt2Am5Eu2GzLk4Db4Ja2Ca10Bg4a8n39a3Ch7DeCh2Ah3Cg6a5Cg4a2Cir7Ada13-a3-10a2
-100b19-59b7Ls2DpAm4Eu4LhLl2Pf3PgJaCa13Bg4a5n40BsObCgChAh5Ch3Ah9Cg7AhCgCi4r6hAd3a11-a3-9a2
-100b16-58b13Dp2Am4Eu3LjLiId4NlDdCa2Dd2FzCa5Bg7a5n39Bs2Bu3Ah25r10h5AdaAd3a8-a-8a2
-100b16-b2-4b-51b11Dp2AmHfAmHe2Am3LxLyIdIb2IcNmDd4DcFz2Ca2Bg8a7n35Bs4Ae3Bu2Ah24r9h6Ad3hAda5-a3-8a2
-100b11-b5-6b-53b9DpHcLrHf2He2LzMaLwLvNhIbIeFlIcDc6HrFzDdBg2Et2Bg3a10n34Bs4Ae4Bu2Ah24r8h9Ad2a4-2a3-5a4
-102b8-2b4-62b8Hc2u5Nk2LeDmGy2NiFl2Dc6HrDdCa-Et5a8Dia3-n6Ce4n20Bs3Ae7Bu4Ah17r2Ahr9h8Ad3a4-2j2Dy-4Dy2a2
-105b-6b2-64b8Dt2u5Nj2Dm3Gy2IeFlGrEpDc2Ep2Dc2-3Et3-a3Oi3a2Gj2Di-n6CeCu3Ce3n17Bs2Ae11Bu4Ah15r13h6Ad2a5-4j4Dy3
-170Fa4c2Ey2Hhb8DtuDtu4-IaDm2Es3PmGrEp6-10GbJl3IfLgGj2Di-2n5CeCu5Ce2Ea3n7Ig2n5BsAe14Bu2Ah13r14h5CwhAda4-4j5Dy2
-170FaHjFa2c2Ey2Hh2Lf4-2b-b2u6IaDmEs2LdIsKsGq3Gs2Gq-4Bz3-4Gb2NuIfNvKe2Di2-2nFn3CeCuDz4Cu2Eh2Ea2n3Oa2Ig7Nz2Ae15Bur7Ahr19h4Cw2OhAda3-4j7
-171Hj3c4EycCc4-4Dt2-u7-EsIsHgKq2Kp2KrGs2Bz12Nw2NnKiKhKcKd2Dk-2FnBhFnNxDz2BhDz3CuEh3Ea4NyIo2Oj3In4Ae17r20hr3h5Cw3Aw2-8j3-j
-171dk2c4Cc3-2Cc2-3u2-3u6PlHg2Bl3Bm2Bz16No2Kg3Dk3-Bh9GaDzEh4EaOcIm2Io2OlIn4Ae16h4r17h9Cw3Aw3-9j3
-148d-2d2-17d2k2c4Cc7-3u2-5u4Mb2Bl4Bm2Bz17KfGl3EnDk-2Bh10Ga3Eh2Jk2Il2ImIlOkAe19h6r14h7-h3CwAw3-11j4
-151d2-17d2k2c4Cc4-6u2-2u6-2Bl6BmBz17MnEnGlEn2Dk-3Bh2Dq3Bh6Ga3Jk2JiFc2JiJj2Ae18h8r9h9-h2-2Aw5-9j4
-154d-16dkc6Cc-6g6u5-3Bl7BmBz12Em2Jm2Ggw6-2Dq3wDq4Bh3Fd2MmMl2Fc5MgJjAe16h11r3hr3h13-Aw7Ns-4j6
-154d-17dc6-g3Jp3g5Jou-Nru-5Bl6Bm2Bz7Em5fEk2GgElw14Dq2BhFd2Ba2Fc2Ba2MkMhMjMiHz2Ae9Gx4Ae2h31-3Aw4-2j2-j6
-173AlJn4g14u-Ow-8Bl5-4Bm3Em2f6Ek2El2w14Fd4Ba6BnBd3Hz4NfGvGx6At3h31-5Aw4-2j9
-173Al6g13-12Bl3-5Bm3f9EkElw14Ba9Bn3AsFh3Bd2LbGv2At9h31-4Aw4j11
-163d-7Al8g13-23Clf9Bk2w13Ba9Bn2As2Fh4BdGw2At12h29-5Aw-2j8-2j
-62c5-95d2-6Al9g13f4-3f6-9Cl2f10Bk2w12Ba9BnAs3BdMz2FhBdGw2At19h23-6j6-5j
-63c12-95Al8g13f7-f15Cl2f11Bkw12Ba6Bn4As4IzFj2sCp2At19h23-7j3-8j
-63c13-87d2-5Al7g14f23Cl2f11Bk2w12Ba5BnAs6HyIzPdFjs2CpLa2CqAt17h23-6j3-8j
-61c-2c16-86c-2Al6g15f24Cl2f12Bk-w10Bn7As5BdHyFj3s3DvIwCq3At9Cp3At3h23-6j
-61c-2c17-80c6fAl4g18f39-w11Dr2As4Cj3Bd3s7Dv2Iw2Cq3AtCqGu3Cp3NgCpKzLch23-7j2
-64c17-80c4-fAl5g18f40-w11Dr2As3Cj2Fk2Bds9Dv4Cq2KuKtGu2KyJvGi2Jz2NbBvh23-5j3-10j-j
-65c4-c13-82f2Al4g19f42-w3Bkw4Dr3As3Cj2Fk2s13Dv3KwKvJtJw2JxGiJrJyt2Bvh22-5j3-13j
-67c16-82f2Alf5g18f24-f16-2Bk2fw4DrAs4Cj4Fks16Eq2Js4KaFut2Bv2h21-h2Nt2-6j-9j
-64c-2c16-81f9g19f24-f21-8Cj2Hw2Mx2Hs2s13EqDl4JuKbFut2Bv2h23j4-15j-11j
-69c2-c11-13c4-63f10gb2g21f19-2f22-7CjHwFg4Hs2s10Eq3Dl5Fu2t2Bv3h4Dh2h12-h3
-69c2-2c10-7c-4c8-60f10gb4g14bg6f18-f22-8Fg6Hts8Ct3KxGtDl4Ert6BvhOqOpDh4h6PhPph2-3h2
-73c10-6c5-c10-57f11gb5g11b5g6f39-9Hu3FgHvHtFi6sCt2FxCtGt2Dl4Ert6BvOn2Bt2Aa2Dh2h6-6hPn
-74c10-5c5-6c6-Fe-54f11gb7g7b7g8f15-f20-11Hu2Hv2Cy6FiCt2Fx5-4Ert6AiOmFs2Bt2Aa3-h2-10p2
-69c-4c11-3c5-9c4Fe2Hic3-51f10g2b7g5b8g9f14-2f18-14Cy5It3FiCt2Fy2Fx2-5t5Ai3Cx2FsBt2Aa2-h4-9p
-65c-2c2-5c18-12Fe2Hi2c6-Bq-46f11gb8gb11g9f15-2f17-14Cy4FpOgEgItNaNc2Fy2-8t4AiAq3Cx3OoBtAa-h3-9p3
-77c16-3c-11c-3c3-BwBq-36d2-7f11gb20g9f16-f16-16Cy2Fp2FrEg2NeNdFyEf-10t3Ai2AqCx5Bt2Aa-12p3
-79c16-23b2-34d2-d-5g4f7gb19g10f31-18CyFp2CvFrEg3EfJh-11t4AiAq5Cx2Bt2Aa-2Dh2-6p4
-82c3-c11-19c-b-36d3-4bgb2g9b18g11f17-f11-20MwMvCvFqFrEgEf3-12t2-tAiAq6CxFsBtAa-2Dh-7p4
-87c11-20b2-35d2-5b5g2b24g10f13Ax5f10-23MuCvFq2Ef3-12t-3tAiAq3Eb3OdIhOeAa2-10p5
-88c9-c2-63b21Bo9Gh2g8f13AxAk3Ax2f7-25Cv2Fq2IkJh2-11s3-2tAi2Aq2EbFo2Ih2EcAa2-10p5
-92c5-c-8c2Mc2Oxc-50y4b16Bo2BrBo4Br4Ghg8f12Ax2Ak4AxGcgf2-6f3-19OfIiCvIjIkDg2-11s2-3t2AiAq2EbFo3Ec2Aa2-9p7
-93c4-8c9-c2-46d2y2b16BoBr9Bo2g8f11Ax2Ak5GcGdJq-3Ab5-20Cf2-Ii2IjDg2-12s2-3t2Ai-2EbFo2Ec2Aa3-4Cz2-3p7
-94c3-7c15-45y2b17BoBr9Bobg9f10AxAk5BjGd2BiAb8-20Cf2-CfFt2Dg2-12s-4tAi2-3Ec4Aa2-5Cz2-2p9
-94c26-46b12-2b3DuHxBr7bg9bgf-f6-fAxAk5Bj3BiAb7-25CfFtDgDf2-11s-4AqAiAq2-3Aa3-7Cz2-p2-2p6
-96c25-48b9-2b2DuEi2HxBr-Br-3b2g6b3g2-8Ak8Bj3Bi3Ab4-22Cf-2CfFtDgDf3-11s-4Aq3-3Aa3-6Cz-Czp4-2p5
-98c24-48b8-2b2DuEi4Dw-2b5g3b8-6Ak9Bj5Bi2Ab2-22Au-6Df3-11s-4Aq3-15Ed2p-2p6
-102c20-Bw-47b6-3b2DuEi3Dw3b18-7Ak6Bj5Bi2Ab3-22Au2-5Df3-11s-5Iu4-13Ed3-p7
-92c-9c17k2cBw3Bq2b-44b6-6Ei2Dw2Mrb10Aob4q4-6AkEjAk3Bj6BiAb3-23Au2-6Df-14e3-2Iu2Bf2-10Bf2Ed4p2-2p2e
-102c13kck4HkBw3Bqb2y-43b3-12Dwb10Ao4Bpq8-2v2Ej3AkBjGfGeBi4Ab3-23Au2-21e4-Bf4-3e2-4Bf2Be2NqEdp-6e2
-98c-2c14k3d2kHkBw3Bq2y2d-58cb9Ao4Bp2q7v6Ej2Gf2GeAb6-24Au2-22e4Bf4-e4-3Bf3Bee2-7e2
-101c10k2c2k2d2k2cIx3Mt2yd2-59Ez3b6Ao4Bp2q8v8Cm2Ab5-25Au2-21e6BeBf3e4Be-Bf3Be2e3-6e-e2
-87m2-11m2c8k7d3kMdIx3d6-56d-Ez3b5Ao5Bpq9v8CmAb5-27Au-23e5BeNp2-2e2Be6e8-e5-2e
-88m3-8m6c4k2d2k2d16-19d-35d-2Ez3b5Ao5Bp2q7v9CmAb3-28Au2-23e8-2e3Be2e13-2e3-4e
-88m3-8m7c3k2d23-54b9Ao5Bp2q6v10Cm2Ab-30Au-24e8-3e9-e5-3e10
-88m3-8m8c3kd25-49c-2b8Ao7Bp2q4HpPjv10Cm-56e9-e10-e20
-98m12kd30-48b11Ao4q4Hp3v11-57e10-e7-e23
-99m11kd31-5d-42b5Ao2b7q7v10-14b-44e9-e7-e6-e16
-98m9Az4d33-47by2bAo2b7q7v9-15b-46e4-8e3-2e5-5e-e10
-98m8Az2d37-46by3Msyb9q4v10-13b-b-46e6-2e-e-6e6-2e-3e4-2e4
-98m8Azd39-46yd3yb3yb3q7v9-12b-52e11-4e-3e-4e3-2e-3e3
-39b-60m5Az2d39-46d4y5Crq9v9-12b-3b-49e10-4e2-3e7-5e4
-39b2-59m6Az2d38-47d4y3dCrq9v9-70e14Fm2JcFme4-5e4
-39b3-59m5Az4d3Af2d30-47d9Cr2q6-2v9-6b2-68e5-2eFm2Jc-13e
-40b2-59m6Az3Af5d29-49d9Cr3q4-5v5Jb2-15b-63e5
-102m7AzAcAfAc2Af2d27-50d9Cr3q4-5Jb6d-2g-5x
-102m9Ac4Af3d25-49d13-q4-4d7-2g2b-2x2-127An
-3b-99m7Ac7Af3d22-50d13-3q2-4d7-6x4-115b2
-b2-28b-b3-2b-64m7Ac9Afd22-50d10-8d11-6x4-115b3
-25b-5b5-3b-64m6Ac9Afd22-49d11-6By2Bx2d9-4x6-115b3
An-25b5-2b5-67m5Ac9Af3d20-49d12-5By2Bx3d8-3x7-116b2-8An3
An2-27b2-3b-b4-b-65m3Ac11Af2d18-50d12JdAj2-2By4Bx2d5-4x7-118b-8An3
An2-37b-b3-65mAc12Afd18-59Jd2Aj4-2By4Bx2d3-7x6-118b2-7An3
An2-36b4-67c2Ac7Dj3GkAfd18-59Aj7-By4Bx2d2-8x6-7b-5b-99b-5b-7An3
-An-38b2-67c2Ac6Dj2Ay2Gk2d17-10d2-48Aj8-By3Bx2d2-7x6-6b-b-105b5-b
-39b-b-b2-64c2Ac6DjAy4Cdd17-60Aj9PkByBx2d3-7x6-6b-108b5-5An
-28b-14b-65c2Ac6DjAy4Cd3d15-59Aj8Fw3PaOzd4-7x6-117b2
-30b-b-11b2-63c9Ay6Cd2d11-62Aj7Fw2Fv3Iyd4-7x5
-109c10Ay5Cd2d8-65Ar2Aj5Fw3Fv2Iyd4-7x5
-109c12Ay4Cdkd6-66Ar2Aj2ArAj3Pb2PcFvd3-10x4
-74c-24c2-8c12Ay5kd5-67Ar6Aj2PoCb-2CbPi
-35b-34c-37c13Ay3Cdk2d5-67Ar7Aj-2Cb4
-108c15k2d7-64Ar10-2Cb5
-2o-105c14k2d7-65Ar9-4Cb3
-108c14k3d5-67Ar9-3Cb2
-108c15k4d3-67Ar9-4Cb
-108c18kd2-68Ck2Ar4Ck2
-99c-c-6c18kd-69Ck7
-107c20-71Ck6-148o2
-107c16-230o2
-106c18-229o3
-106c18-230o5
-106c17-231o5
-106c13-234o5
-106c12-234o5
-105c13-233o6
-105c12-233o5
-3o-101c11-232o6
-3o-100c11-232o5
-104c11-231o6
-104c10-103Ck-128o5
-104c11-231o3
-104c11-231o
-104c9-245o
-104c9-232o2
-104c8-6c5
-104c8-6c4-227o
-105c8
-106c11-66l
-108c6`.split('\n');

/** The editions of the place's main languages at a point, picked by hand, by host label, in alphabetical order, so that no side comes first; none where only English is, and at sea. @param {number} lat @param {number} lng @returns {string[]} */
export function placeEditions(lat, lng) {
  let left = Math.floor((lng + 180) % 360);
  for (const [, set, run] of (ROWS[Math.min(179, Math.floor(90 - lat))] ?? '').matchAll(/(-|[A-Z]?[a-z])(\d*)/g)) {
    left -= Number(run || 1);
    if (left >= 0) continue;
    return set === '-' ? [] : SETS[(set.length > 1 ? (set.charCodeAt(0) - 64) * 26 : 0) + set.charCodeAt(set.length - 1) - 97].split(',');
  }
  return [];
}
